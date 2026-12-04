use fast_image_resize as fr;
use image::codecs::jpeg::JpegEncoder;
use image::metadata::Orientation;
use image::{DynamicImage, ExtendedColorType, ImageDecoder, ImageFormat, ImageReader, RgbImage};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedPalette {
    pub dominant: String,
    pub edge: String,
    pub dark: String,
    pub light: String,
    pub swatches: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedImageMeta {
    pub id: String,
    pub name: String,
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub preview_width: u32,
    pub preview_height: u32,
    pub palette: ExtractedPalette,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CropRect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorAdjustments {
    pub exposure: f32,
    pub contrast: f32,
    pub highlights: f32,
    pub shadows: f32,
    pub warmth: f32,
    pub tint: f32,
    pub saturation: f32,
    pub vibrance: f32,
    pub sharpen: f32,
    pub vignette: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameSettings {
    pub mode: String,
    pub aspect_preset: String,
    pub aspect_inverted: bool,
    pub padding_percent: f32,
    pub fill_type: String,
    pub solid_color: String,
    pub auto_color_mode: String,
    pub blur_radius: f32,
    pub blur_brightness: f32,
    pub blur_saturation: f32,
    pub corner_radius: f32,
    pub shadow_opacity: f32,
    pub inner_border_width: f32,
    pub inner_border_color: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeometrySettings {
    pub rotation90: u16,
    pub straighten: f32,
    pub flip_h: bool,
    pub flip_v: bool,
    pub crop: CropRect,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditState {
    pub frame: FrameSettings,
    pub geometry: GeometrySettings,
    pub adjustments: ColorAdjustments,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSettings {
    pub format: String,
    pub quality: u8,
    pub resolution_preset: String,
    #[allow(dead_code)]
    pub suffix: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    pub id: String,
    pub output_path: String,
    pub edits: EditState,
    pub palette: ExtractedPalette,
    pub export: ExportSettings,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub elapsed_ms: u64,
}

pub struct CachedPhoto {
    pub full_rgb: Arc<RgbImage>,
    pub preview_jpeg: Vec<u8>,
}

#[derive(Clone)]
pub struct ImageStore {
    inner: Arc<Mutex<HashMap<String, CachedPhoto>>>,
}

impl ImageStore {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn insert(&self, id: String, item: CachedPhoto) {
        if let Ok(mut map) = self.inner.lock() {
            map.insert(id, item);
        }
    }

    pub fn get_full(&self, id: &str) -> Result<Arc<RgbImage>, String> {
        let map = self.inner.lock().map_err(|_| "Store lock poisoned")?;
        map.get(id)
            .map(|c| Arc::clone(&c.full_rgb))
            .ok_or_else(|| format!("Image not found in cache: {id}"))
    }

    pub fn get_preview_bytes(&self, id: &str) -> Result<Vec<u8>, String> {
        let map = self.inner.lock().map_err(|_| "Store lock poisoned")?;
        map.get(id)
            .map(|c| c.preview_jpeg.clone())
            .ok_or_else(|| format!("Preview not found for image: {id}"))
    }

    pub fn remove(&self, id: &str) {
        if let Ok(mut map) = self.inner.lock() {
            map.remove(id);
        }
    }
}

fn simd_resize_rgb(
    src: &RgbImage,
    dst_w: u32,
    dst_h: u32,
    filter: fr::FilterType,
) -> Result<RgbImage, String> {
    let dst_w = dst_w.max(1);
    let dst_h = dst_h.max(1);
    if src.width() == dst_w && src.height() == dst_h {
        return Ok(src.clone());
    }

    let src_view = fr::images::ImageRef::new(
        src.width(),
        src.height(),
        src.as_raw(),
        fr::PixelType::U8x3,
    )
    .map_err(|e| format!("Resize src error: {e}"))?;

    let mut dst_img = fr::images::Image::new(dst_w, dst_h, fr::PixelType::U8x3);
    let mut resizer = fr::Resizer::new();
    let options = fr::ResizeOptions::new().resize_alg(fr::ResizeAlg::Convolution(filter));

    resizer
        .resize(&src_view, &mut dst_img, Some(&options))
        .map_err(|e| format!("SIMD resize error: {e}"))?;

    RgbImage::from_raw(dst_w, dst_h, dst_img.into_vec())
        .ok_or_else(|| "Failed to build RgbImage from resized buffer".to_string())
}

fn rgb_to_hex(r: f32, g: f32, b: f32) -> String {
    let c = |v: f32| v.round().clamp(0.0, 255.0) as u8;
    format!("#{:02x}{:02x}{:02x}", c(r), c(g), c(b))
}

fn hex_to_rgb_norm(hex: &str) -> [f32; 3] {
    let clean = hex.trim_start_matches('#');
    if clean.len() == 6 {
        if let Ok(v) = u32::from_str_radix(clean, 16) {
            return [
                ((v >> 16) & 255) as f32 / 255.0,
                ((v >> 8) & 255) as f32 / 255.0,
                (v & 255) as f32 / 255.0,
            ];
        }
    }
    [1.0, 1.0, 1.0]
}

fn extract_palette(img: &RgbImage) -> ExtractedPalette {
    let small = simd_resize_rgb(img, 48, 48, fr::FilterType::Bilinear).unwrap_or_else(|_| img.clone());
    let (w, h) = small.dimensions();

    let (mut sr, mut sg, mut sb, mut total) = (0.0f64, 0.0f64, 0.0f64, 0u64);
    let (mut er, mut eg, mut eb, mut edge_count) = (0.0f64, 0.0f64, 0.0f64, 0u64);
    let mut buckets: HashMap<u16, (f64, f64, f64, u32)> = HashMap::new();

    for y in 0..h {
        for x in 0..w {
            let p = small.get_pixel(x, y);
            let (r, g, b) = (p[0] as f64, p[1] as f64, p[2] as f64);
            sr += r;
            sg += g;
            sb += b;
            total += 1;

            if x < 3 || x + 3 >= w || y < 3 || y + 3 >= h {
                er += r;
                eg += g;
                eb += b;
                edge_count += 1;
            }

            let key = (((p[0] as u16) >> 5) << 6)
                | (((p[1] as u16) >> 5) << 3)
                | ((p[2] as u16) >> 5);
            let entry = buckets.entry(key).or_insert((0.0, 0.0, 0.0, 0));
            entry.0 += r;
            entry.1 += g;
            entry.2 += b;
            entry.3 += 1;
        }
    }

    let t = total.max(1) as f64;
    let (dr, dg, db) = ((sr / t) as f32, (sg / t) as f32, (sb / t) as f32);
    let et = edge_count.max(1) as f64;
    let (er, eg, eb) = ((er / et) as f32, (eg / et) as f32, (eb / et) as f32);

    let mut sorted: Vec<_> = buckets.into_values().collect();
    sorted.sort_by(|a, b| b.3.cmp(&a.3));

    let mut swatches = Vec::with_capacity(5);
    let mut chosen: Vec<[f32; 3]> = Vec::with_capacity(5);
    for (br, bg, bb, cnt) in sorted {
        if swatches.len() >= 5 {
            break;
        }
        let c = cnt as f64;
        let rgb = [(br / c) as f32, (bg / c) as f32, (bb / c) as f32];
        let close = chosen.iter().any(|p| {
            let d0 = rgb[0] - p[0];
            let d1 = rgb[1] - p[1];
            let d2 = rgb[2] - p[2];
            (d0 * d0 + d1 * d1 + d2 * d2).sqrt() < 42.0
        });
        if !close {
            chosen.push(rgb);
            swatches.push(rgb_to_hex(rgb[0], rgb[1], rgb[2]));
        }
    }

    ExtractedPalette {
        dominant: rgb_to_hex(dr, dg, db),
        edge: rgb_to_hex(er, eg, eb),
        dark: rgb_to_hex(dr * 0.16 + 8.0, dg * 0.16 + 8.0, db * 0.16 + 10.0),
        light: rgb_to_hex(dr * 0.12 + 220.0, dg * 0.12 + 219.0, db * 0.12 + 216.0),
        swatches,
    }
}

pub fn load_image_internal(path: &str, store: &ImageStore) -> Result<LoadedImageMeta, String> {
    let reader = ImageReader::open(path)
        .map_err(|e| format!("Failed to open image '{path}': {e}"))?
        .with_guessed_format()
        .map_err(|e| format!("Failed to detect format: {e}"))?;

    let mut decoder = reader
        .into_decoder()
        .map_err(|e| format!("Failed to initialize decoder: {e}"))?;

    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut dyn_img =
        DynamicImage::from_decoder(decoder).map_err(|e| format!("Decode failed: {e}"))?;
    dyn_img.apply_orientation(orientation);

    let full_rgb = dyn_img.to_rgb8();
    let (width, height) = full_rgb.dimensions();

    // Build fast 2048px GPU preview buffer (JPEG Q86) for zero-base64 binary IPC.
    // CatmullRom + SIMD is ~2.5x faster than Lanczos3 while staying razor-sharp for preview;
    // final exports still use full Lanczos3.
    let max_edge = 2048u32;
    let max_dim = width.max(height);
    let (preview_w, preview_h, preview_img) = if max_dim > max_edge {
        let scale = max_edge as f32 / max_dim as f32;
        let pw = (width as f32 * scale).round().max(1.0) as u32;
        let ph = (height as f32 * scale).round().max(1.0) as u32;
        let resized = simd_resize_rgb(&full_rgb, pw, ph, fr::FilterType::CatmullRom)?;
        (pw, ph, resized)
    } else {
        (width, height, full_rgb.clone())
    };

    // Extract palette from the already-downsampled preview (much faster on 24MP-50MP photos)
    let palette = extract_palette(&preview_img);

    let mut preview_jpeg = Vec::with_capacity((preview_w * preview_h / 6) as usize);
    {
        let mut enc = JpegEncoder::new_with_quality(&mut preview_jpeg, 86);
        enc.encode(
            preview_img.as_raw(),
            preview_w,
            preview_h,
            ExtendedColorType::Rgb8,
        )
        .map_err(|e| format!("Preview encode failed: {e}"))?;
    }

    let id = Uuid::new_v4().to_string();
    let name = Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "photo.jpg".to_string());

    store.insert(
        id.clone(),
        CachedPhoto {
            full_rgb: Arc::new(full_rgb),
            preview_jpeg,
        },
    );

    Ok(LoadedImageMeta {
        id,
        name,
        path: path.to_string(),
        width,
        height,
        preview_width: preview_w,
        preview_height: preview_h,
        palette,
    })
}

#[inline]
fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let t = ((x - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn mix(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

#[inline]
fn sd_rounded_box(px: f32, py: f32, bx: f32, by: f32, r: f32) -> f32 {
    let qx = px.abs() - bx + r;
    let qy = py.abs() - by + r;
    let outside = (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt();
    let inside = qx.max(qy).min(0.0);
    outside + inside - r
}

#[inline]
fn sample_bilinear(img: &RgbImage, u: f32, v: f32) -> [f32; 3] {
    let (w, h) = img.dimensions();
    let fx = (u.clamp(0.0, 1.0) * (w.saturating_sub(1)) as f32).clamp(0.0, (w - 1) as f32);
    let fy = (v.clamp(0.0, 1.0) * (h.saturating_sub(1)) as f32).clamp(0.0, (h - 1) as f32);
    let x0 = fx.floor() as u32;
    let y0 = fy.floor() as u32;
    let x1 = (x0 + 1).min(w - 1);
    let y1 = (y0 + 1).min(h - 1);
    let tx = fx - x0 as f32;
    let ty = fy - y0 as f32;

    let p00 = img.get_pixel(x0, y0);
    let p10 = img.get_pixel(x1, y0);
    let p01 = img.get_pixel(x0, y1);
    let p11 = img.get_pixel(x1, y1);

    let mut out = [0.0f32; 3];
    for c in 0..3 {
        let top = mix(p00[c] as f32, p10[c] as f32, tx);
        let bot = mix(p01[c] as f32, p11[c] as f32, tx);
        out[c] = mix(top, bot, ty) / 255.0;
    }
    out
}

fn oriented_to_source_uv(
    uv_x: f32,
    uv_y: f32,
    src_w: f32,
    src_h: f32,
    rot_idx: u8,
    flip_h: f32,
    flip_v: f32,
    straighten_rad: f32,
    straighten_scale: f32,
) -> (f32, f32) {
    let mut px = (uv_x - 0.5) * flip_h;
    let mut py = (uv_y - 0.5) * flip_v;

    let (ow, oh) = if rot_idx == 1 || rot_idx == 3 {
        (src_h, src_w)
    } else {
        (src_w, src_h)
    };
    let aspect = ow / oh.max(1.0);

    if straighten_rad.abs() > 0.0001 {
        let ax = px * aspect;
        let ay = py;
        let c = (-straighten_rad).cos();
        let s = (-straighten_rad).sin();
        let rx = (ax * c - ay * s) / straighten_scale.max(1.0);
        let ry = (ax * s + ay * c) / straighten_scale.max(1.0);
        px = rx / aspect;
        py = ry;
    }

    let ox = px + 0.5;
    let oy = py + 0.5;
    match rot_idx {
        1 => (oy, 1.0 - ox),
        2 => (1.0 - ox, 1.0 - oy),
        3 => (1.0 - oy, ox),
        _ => (ox, oy),
    }
}

/// Fast separable box-approximated Gaussian blur (3 passes = near-exact Gaussian)
fn fast_gaussian_blur(img: &RgbImage, radius: usize) -> RgbImage {
    let (w, h) = img.dimensions();
    let (wu, hu) = (w as usize, h as usize);
    let r = radius.clamp(1, 64);
    let mut buf: Vec<f32> = img.as_raw().iter().map(|&v| v as f32).collect();
    let mut tmp = vec![0.0f32; buf.len()];

    for _ in 0..3 {
        // Horizontal
        tmp.par_chunks_mut(wu * 3).enumerate().for_each(|(y, row)| {
            let src_row = &buf[y * wu * 3..(y + 1) * wu * 3];
            let mut acc = [0.0f32; 3];
            let inv = 1.0 / (2 * r + 1) as f32;
            for i in -(r as isize)..=(r as isize) {
                let x = i.clamp(0, (wu - 1) as isize) as usize;
                acc[0] += src_row[x * 3];
                acc[1] += src_row[x * 3 + 1];
                acc[2] += src_row[x * 3 + 2];
            }
            for x in 0..wu {
                row[x * 3] = acc[0] * inv;
                row[x * 3 + 1] = acc[1] * inv;
                row[x * 3 + 2] = acc[2] * inv;
                let rem_x = (x as isize - r as isize).clamp(0, (wu - 1) as isize) as usize;
                let add_x = (x as isize + r as isize + 1).clamp(0, (wu - 1) as isize) as usize;
                for c in 0..3 {
                    acc[c] += src_row[add_x * 3 + c] - src_row[rem_x * 3 + c];
                }
            }
        });

        // Vertical
        buf.par_chunks_mut(wu * 3).enumerate().for_each(|(y, row)| {
            let inv = 1.0 / (2 * r + 1) as f32;
            for x in 0..wu {
                let mut acc = [0.0f32; 3];
                for dy in -(r as isize)..=(r as isize) {
                    let sy = (y as isize + dy).clamp(0, (hu - 1) as isize) as usize;
                    let idx = (sy * wu + x) * 3;
                    acc[0] += tmp[idx];
                    acc[1] += tmp[idx + 1];
                    acc[2] += tmp[idx + 2];
                }
                row[x * 3] = acc[0] * inv;
                row[x * 3 + 1] = acc[1] * inv;
                row[x * 3 + 2] = acc[2] * inv;
            }
        });
    }

    let out_u8: Vec<u8> = buf.into_iter().map(|v| v.round().clamp(0.0, 255.0) as u8).collect();
    RgbImage::from_raw(w, h, out_u8).unwrap_or_else(|| img.clone())
}

fn resolve_preset_aspect(preset: &str, inverted: bool, src_aspect: f32) -> Option<f32> {
    let base = match preset {
        "4:5" => Some(4.0 / 5.0),
        "3:4" => Some(3.0 / 4.0),
        "1:1" => Some(1.0),
        "9:16" => Some(9.0 / 16.0),
        "1.91:1" => Some(1.91),
        "original" => Some(src_aspect),
        "free" => None,
        _ => Some(src_aspect),
    }?;
    Some(if inverted { 1.0 / base } else { base })
}

#[inline]
fn apply_color_pipeline(mut col: [f32; 3], adj: &ColorAdjustments, lx: f32, ly: f32) -> [f32; 3] {
    // 1. Exposure
    let exp_mult = 2.0f32.powf(adj.exposure);
    col[0] *= exp_mult;
    col[1] *= exp_mult;
    col[2] *= exp_mult;

    // 2. Warmth & Tint
    let warmth = adj.warmth / 100.0;
    let tint = adj.tint / 100.0;
    col[0] = (col[0] * (1.0 + warmth * 0.18 + tint * 0.06)).max(0.0);
    col[1] = (col[1] * (1.0 - tint * 0.12)).max(0.0);
    col[2] = (col[2] * (1.0 - warmth * 0.18 + tint * 0.06)).max(0.0);

    // 3. Shadows & Highlights
    let luma = col[0] * 0.2126 + col[1] * 0.7152 + col[2] * 0.0722;
    let shadow_mask = (1.0 - smoothstep(0.0, 0.62, luma)).powf(1.4);
    let highlight_mask = smoothstep(0.38, 1.0, luma).powf(1.4);
    let tone_shift = (adj.shadows / 100.0) * 0.42 * shadow_mask
        + (adj.highlights / 100.0) * 0.42 * highlight_mask;
    for c in &mut col {
        *c = (*c + tone_shift).clamp(0.0, 1.5);
    }

    // 4. Contrast
    let contrast = adj.contrast / 100.0;
    let cf = if contrast >= 0.0 {
        1.0 + contrast * 0.9
    } else {
        1.0 + contrast * 0.65
    };
    for c in &mut col {
        *c = ((*c - 0.5) * cf + 0.5).clamp(0.0, 1.0);
    }

    // 5. Vibrance
    let max_c = col[0].max(col[1]).max(col[2]);
    let min_c = col[0].min(col[1]).min(col[2]);
    let sat_curr = max_c - min_c;
    let luma2 = col[0] * 0.2126 + col[1] * 0.7152 + col[2] * 0.0722;
    let vib_amt = (adj.vibrance / 100.0) * (1.0 - sat_curr) * 0.85;
    for c in &mut col {
        *c = mix(luma2, *c, 1.0 + vib_amt);
    }

    // 6. Saturation
    let luma3 = col[0] * 0.2126 + col[1] * 0.7152 + col[2] * 0.0722;
    let sat_f = 1.0 + adj.saturation / 100.0;
    for c in &mut col {
        *c = mix(luma3, *c, sat_f).clamp(0.0, 1.0);
    }

    // 7. Vignette
    let vig_amt = adj.vignette / 100.0;
    if vig_amt > 0.001 {
        let dx = (lx - 0.5) * 1.45;
        let dy = (ly - 0.5) * 1.45;
        let dist = dx * dx + dy * dy;
        let vig = 1.0 - smoothstep(0.35, 1.55, dist) * vig_amt * 0.78;
        for c in &mut col {
            *c *= vig;
        }
    }

    [
        col[0].clamp(0.0, 1.0),
        col[1].clamp(0.0, 1.0),
        col[2].clamp(0.0, 1.0),
    ]
}

pub fn export_image_internal(
    req: ExportRequest,
    store: &ImageStore,
) -> Result<ExportResult, String> {
    let start = Instant::now();
    let full_src = store.get_full(&req.id)?;
    let (src_w, src_h) = full_src.dimensions();

    let rot_idx = ((req.edits.geometry.rotation90 / 90) % 4) as u8;
    let (ow, oh) = if rot_idx == 1 || rot_idx == 3 {
        (src_h, src_w)
    } else {
        (src_w, src_h)
    };
    let oriented_aspect = ow as f32 / oh.max(1) as f32;

    let crop = &req.edits.geometry.crop;
    let cropped_w = (ow as f32 * crop.width).round().max(1.0) as u32;
    let cropped_h = (oh as f32 * crop.height).round().max(1.0) as u32;
    let cropped_aspect = cropped_w as f32 / cropped_h.max(1) as f32;

    let frame = &req.edits.frame;
    let is_pad = frame.mode == "pad" || frame.mode == "pad-crop";
    let target_aspect = resolve_preset_aspect(
        &frame.aspect_preset,
        frame.aspect_inverted,
        oriented_aspect,
    )
    .unwrap_or(cropped_aspect);
    let canvas_aspect = if is_pad {
        target_aspect
    } else {
        cropped_aspect
    };

    let target_width_opt = match req.export.resolution_preset.as_str() {
        "ig-1080" => Some(1080u32),
        "ig-1440" => Some(1440u32),
        "4k-2160" => Some(2160u32),
        _ => None,
    };

    let (canvas_w, canvas_h) = if let Some(tw) = target_width_opt {
        (tw, (tw as f32 / canvas_aspect).round().max(1.0) as u32)
    } else {
        let pad_factor = if is_pad {
            1.0 / (1.0 - (frame.padding_percent / 100.0) * 2.0).max(0.2)
        } else {
            1.0
        };
        if cropped_aspect >= canvas_aspect {
            let cw = (cropped_w as f32 * pad_factor).round().max(1.0) as u32;
            let ch = (cw as f32 / canvas_aspect).round().max(1.0) as u32;
            (cw, ch)
        } else {
            let ch = (cropped_h as f32 * pad_factor).round().max(1.0) as u32;
            let cw = (ch as f32 * canvas_aspect).round().max(1.0) as u32;
            (cw, ch)
        }
    };

    // Compute destination pixel rect
    let (dest_x, dest_y, dest_w, dest_h) = if is_pad {
        let pad_ratio = (frame.padding_percent / 100.0).clamp(0.0, 0.42);
        let min_dim = canvas_w.min(canvas_h) as f32;
        let pad_px = min_dim * pad_ratio;
        let avail_w = (canvas_w as f32 - pad_px * 2.0).max(1.0);
        let avail_h = (canvas_h as f32 - pad_px * 2.0).max(1.0);
        let avail_aspect = avail_w / avail_h;
        let (iw, ih) = if cropped_aspect > avail_aspect {
            (avail_w, avail_w / cropped_aspect)
        } else {
            (avail_h * cropped_aspect, avail_h)
        };
        (
            (canvas_w as f32 - iw) * 0.5,
            (canvas_h as f32 - ih) * 0.5,
            iw,
            ih,
        )
    } else {
        (0.0, 0.0, canvas_w as f32, canvas_h as f32)
    };

    // Straighten auto-scale
    let straighten_rad = req.edits.geometry.straighten.to_radians();
    let abs_a = straighten_rad.abs();
    let straighten_scale = if abs_a > 0.0001 {
        let s = abs_a.sin();
        let c = abs_a.cos();
        (c + s * oriented_aspect).max(c + s / oriented_aspect)
    } else {
        1.0
    };
    let flip_h = if req.edits.geometry.flip_h { -1.0 } else { 1.0 };
    let flip_v = if req.edits.geometry.flip_v { -1.0 } else { 1.0 };

    // Step 1: Build high-quality cropped & resized destination photo buffer
    let photo_w = dest_w.round().max(1.0) as u32;
    let photo_h = dest_h.round().max(1.0) as u32;

    // Fast path when straighten is 0: exact crop + SIMD Lanczos3 resize!
    let mut graded_photo = if abs_a <= 0.0001 {
        let mut oriented = match rot_idx {
            1 => image::imageops::rotate90(full_src.as_ref()),
            2 => image::imageops::rotate180(full_src.as_ref()),
            3 => image::imageops::rotate270(full_src.as_ref()),
            _ => full_src.as_ref().clone(),
        };
        if req.edits.geometry.flip_h {
            image::imageops::flip_horizontal_in_place(&mut oriented);
        }
        if req.edits.geometry.flip_v {
            image::imageops::flip_vertical_in_place(&mut oriented);
        }
        let cx = (crop.x * ow as f32).round().clamp(0.0, (ow - 1) as f32) as u32;
        let cy = (crop.y * oh as f32).round().clamp(0.0, (oh - 1) as f32) as u32;
        let cw = (crop.width * ow as f32).round().max(1.0).min((ow - cx) as f32) as u32;
        let ch = (crop.height * oh as f32).round().max(1.0).min((oh - cy) as f32) as u32;
        let cropped = image::imageops::crop_imm(&oriented, cx, cy, cw, ch).to_image();
        simd_resize_rgb(&cropped, photo_w, photo_h, fr::FilterType::Lanczos3)?
    } else {
        // Straightened parallel bilinear resample directly at target resolution
        let mut raw = vec![0u8; (photo_w * photo_h * 3) as usize];
        raw.par_chunks_mut((photo_w * 3) as usize)
            .enumerate()
            .for_each(|(y, row)| {
                let ly = (y as f32 + 0.5) / photo_h as f32;
                let oy = crop.y + ly * crop.height;
                for x in 0..photo_w {
                    let lx = (x as f32 + 0.5) / photo_w as f32;
                    let ox = crop.x + lx * crop.width;
                    let (su, sv) = oriented_to_source_uv(
                        ox,
                        oy,
                        src_w as f32,
                        src_h as f32,
                        rot_idx,
                        flip_h,
                        flip_v,
                        straighten_rad,
                        straighten_scale,
                    );
                    let rgb = sample_bilinear(full_src.as_ref(), su, sv);
                    let idx = (x * 3) as usize;
                    row[idx] = (rgb[0] * 255.0).round() as u8;
                    row[idx + 1] = (rgb[1] * 255.0).round() as u8;
                    row[idx + 2] = (rgb[2] * 255.0).round() as u8;
                }
            });
        RgbImage::from_raw(photo_w, photo_h, raw).ok_or("Straighten buffer error")?
    };

    // Optional Unsharp Mask Sharpen (parallel)
    let sharpen = req.edits.adjustments.sharpen / 100.0;
    if sharpen > 0.001 {
        let orig_copy = graded_photo.clone();
        let (pw, ph) = (photo_w as usize, photo_h as usize);
        let src_bytes = orig_copy.as_raw();
        graded_photo
            .as_mut()
            .par_chunks_mut(pw * 3)
            .enumerate()
            .for_each(|(y, row)| {
                let ym1 = y.saturating_sub(1);
                let yp1 = (y + 1).min(ph - 1);
                for x in 0..pw {
                    let xm1 = x.saturating_sub(1);
                    let xp1 = (x + 1).min(pw - 1);
                    for c in 0..3 {
                        let center = src_bytes[(y * pw + x) * 3 + c] as f32;
                        let blur = (src_bytes[(y * pw + xm1) * 3 + c] as f32
                            + src_bytes[(y * pw + xp1) * 3 + c] as f32
                            + src_bytes[(ym1 * pw + x) * 3 + c] as f32
                            + src_bytes[(yp1 * pw + x) * 3 + c] as f32)
                            * 0.25;
                        let v = center + (center - blur) * (sharpen * 1.45);
                        row[x * 3 + c] = v.round().clamp(0.0, 255.0) as u8;
                    }
                }
            });
    }

    // Apply 7-stage color & tone pipeline in parallel across all cores
    let adj = &req.edits.adjustments;
    graded_photo
        .as_mut()
        .par_chunks_mut((photo_w * 3) as usize)
        .enumerate()
        .for_each(|(y, row)| {
            let ly = (y as f32 + 0.5) / photo_h as f32;
            for x in 0..photo_w {
                let lx = (x as f32 + 0.5) / photo_w as f32;
                let idx = (x * 3) as usize;
                let rgb = [
                    row[idx] as f32 / 255.0,
                    row[idx + 1] as f32 / 255.0,
                    row[idx + 2] as f32 / 255.0,
                ];
                let out = apply_color_pipeline(rgb, adj, lx, ly);
                row[idx] = (out[0] * 255.0).round() as u8;
                row[idx + 1] = (out[1] * 255.0).round() as u8;
                row[idx + 2] = (out[2] * 255.0).round() as u8;
            }
        });

    // Step 2: Prepare blurred background if needed
    let needs_blur = is_pad && frame.fill_type == "blur";
    let blurred_bg = if needs_blur {
        let small = simd_resize_rgb(full_src.as_ref(), 256, 256, fr::FilterType::Bilinear)?;
        let r = ((frame.blur_radius * 0.45).round() as usize).clamp(2, 32);
        Some(fast_gaussian_blur(&small, r))
    } else {
        None
    };

    let bg_hex = if frame.fill_type == "auto" {
        match frame.auto_color_mode.as_str() {
            "dominant" => &req.palette.dominant,
            "edge" => &req.palette.edge,
            "dark" => &req.palette.dark,
            "light" => &req.palette.light,
            _ => &frame.solid_color,
        }
    } else {
        &frame.solid_color
    };
    let bg_solid = hex_to_rgb_norm(bg_hex);
    let inner_border_rgb = hex_to_rgb_norm(&frame.inner_border_color);

    let dest_min = dest_w.min(dest_h);
    let corner_r = if is_pad {
        ((frame.corner_radius / 100.0) * dest_min).min(dest_min * 0.5)
    } else {
        0.0
    };
    let shadow_opacity = if is_pad {
        (frame.shadow_opacity / 100.0).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let inner_border_px = if is_pad {
        (frame.inner_border_width / 1080.0) * canvas_w.min(canvas_h) as f32
    } else {
        0.0
    };

    let rect_cx = dest_x + dest_w * 0.5;
    let rect_cy = dest_y + dest_h * 0.5;
    let half_w = dest_w * 0.5;
    let half_h = dest_h * 0.5;
    let min_canvas_dim = canvas_w.min(canvas_h) as f32;
    let shadow_spread = (min_canvas_dim * 0.032).max(6.0);
    let shadow_offset_y = min_canvas_dim * 0.012;
    let blur_bright = frame.blur_brightness / 100.0;
    let blur_sat = frame.blur_saturation / 100.0;

    // Step 3: Parallel Composite Pass (Background + Drop Shadow + Anti-Aliased Rounded Photo + Inner Border)
    let mut canvas_raw = vec![0u8; (canvas_w * canvas_h * 3) as usize];
    canvas_raw
        .par_chunks_mut((canvas_w * 3) as usize)
        .enumerate()
        .for_each(|(y, row)| {
            let py = y as f32 + 0.5;
            let uv_y = py / canvas_h as f32;

            for x in 0..canvas_w {
                let px = x as f32 + 0.5;
                let uv_x = px / canvas_w as f32;

                // Backdrop color
                let mut bg = if let Some(ref btex) = blurred_bg {
                    let mut cx = uv_x - 0.5;
                    let mut cy = uv_y - 0.5;
                    if canvas_aspect > oriented_aspect {
                        cy *= oriented_aspect / canvas_aspect;
                    } else {
                        cx *= canvas_aspect / oriented_aspect;
                    }
                    let (su, sv) = oriented_to_source_uv(
                        (cx + 0.5).clamp(0.0, 1.0),
                        (cy + 0.5).clamp(0.0, 1.0),
                        src_w as f32,
                        src_h as f32,
                        rot_idx,
                        flip_h,
                        flip_v,
                        straighten_rad,
                        straighten_scale,
                    );
                    let mut c = sample_bilinear(
                        btex,
                        (su * 0.96 + 0.02).clamp(0.005, 0.995),
                        (sv * 0.96 + 0.02).clamp(0.005, 0.995),
                    );
                    let luma = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
                    for ch in &mut c {
                        *ch = (mix(luma, *ch, 1.0 + blur_sat) + blur_bright).clamp(0.0, 1.0);
                    }
                    c
                } else {
                    bg_solid
                };

                let dist = sd_rounded_box(px - rect_cx, py - rect_cy, half_w, half_h, corner_r);

                if shadow_opacity > 0.001 && dist > -1.0 {
                    let s_dist = sd_rounded_box(
                        px - rect_cx,
                        py - rect_cy - shadow_offset_y,
                        half_w,
                        half_h,
                        corner_r,
                    );
                    let s_alpha =
                        ((-s_dist.max(0.0) * 2.4 / shadow_spread).exp() * shadow_opacity * 0.58)
                            .clamp(0.0, 0.75);
                    for ch in &mut bg {
                        *ch *= 1.0 - s_alpha;
                    }
                }

                let mask = 1.0 - smoothstep(-0.65, 0.65, dist);
                let final_rgb = if mask <= 0.001 {
                    bg
                } else {
                    let lx = ((px - dest_x) / dest_w.max(1.0)).clamp(0.0, 1.0);
                    let ly = ((py - dest_y) / dest_h.max(1.0)).clamp(0.0, 1.0);
                    let sx = (lx * (photo_w - 1) as f32).round() as u32;
                    let sy = (ly * (photo_h - 1) as f32).round() as u32;
                    let p = graded_photo.get_pixel(sx, sy);
                    let mut photo_rgb = [
                        p[0] as f32 / 255.0,
                        p[1] as f32 / 255.0,
                        p[2] as f32 / 255.0,
                    ];

                    if inner_border_px > 0.5 {
                        let inner_dist = sd_rounded_box(
                            px - rect_cx,
                            py - rect_cy,
                            (half_w - inner_border_px).max(1.0),
                            (half_h - inner_border_px).max(1.0),
                            (corner_r - inner_border_px).max(0.0),
                        );
                        let b_mix = smoothstep(-0.5, 0.5, inner_dist);
                        for c in 0..3 {
                            photo_rgb[c] = mix(photo_rgb[c], inner_border_rgb[c], b_mix);
                        }
                    }

                    [
                        mix(bg[0], photo_rgb[0], mask),
                        mix(bg[1], photo_rgb[1], mask),
                        mix(bg[2], photo_rgb[2], mask),
                    ]
                };

                let idx = (x * 3) as usize;
                row[idx] = (final_rgb[0] * 255.0).round().clamp(0.0, 255.0) as u8;
                row[idx + 1] = (final_rgb[1] * 255.0).round().clamp(0.0, 255.0) as u8;
                row[idx + 2] = (final_rgb[2] * 255.0).round().clamp(0.0, 255.0) as u8;
            }
        });

    let final_img = RgbImage::from_raw(canvas_w, canvas_h, canvas_raw)
        .ok_or("Failed to assemble output canvas")?;

    // Step 4: Fast Encode directly to disk
    let out_file = File::create(&req.output_path)
        .map_err(|e| format!("Failed to create output file '{}': {e}", req.output_path))?;
    let mut writer = BufWriter::new(out_file);

    match req.export.format.as_str() {
        "jpeg" | "jpg" => {
            let quality = req.export.quality.clamp(1, 100);
            let mut enc = JpegEncoder::new_with_quality(&mut writer, quality);
            enc.encode(
                final_img.as_raw(),
                canvas_w,
                canvas_h,
                ExtendedColorType::Rgb8,
            )
            .map_err(|e| format!("JPEG encode error: {e}"))?;
        }
        "png" => {
            DynamicImage::ImageRgb8(final_img)
                .write_to(&mut writer, ImageFormat::Png)
                .map_err(|e| format!("PNG encode error: {e}"))?;
        }
        "webp" => {
            DynamicImage::ImageRgb8(final_img)
                .write_to(&mut writer, ImageFormat::WebP)
                .map_err(|e| format!("WebP encode error: {e}"))?;
        }
        other => return Err(format!("Unsupported export format: {other}")),
    }

    Ok(ExportResult {
        path: req.output_path,
        width: canvas_w,
        height: canvas_h,
        elapsed_ms: start.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;
    use std::fs;

    fn sample_edits() -> EditState {
        EditState {
            frame: FrameSettings {
                mode: "pad".into(),
                aspect_preset: "4:5".into(),
                aspect_inverted: false,
                padding_percent: 10.0,
                fill_type: "solid".into(),
                solid_color: "#ffffff".into(),
                auto_color_mode: "edge".into(),
                blur_radius: 24.0,
                blur_brightness: -10.0,
                blur_saturation: -10.0,
                corner_radius: 4.0,
                shadow_opacity: 35.0,
                inner_border_width: 2.0,
                inner_border_color: "#ffffff".into(),
            },
            geometry: GeometrySettings {
                rotation90: 0,
                straighten: 0.0,
                flip_h: false,
                flip_v: false,
                crop: CropRect {
                    x: 0.0,
                    y: 0.0,
                    width: 1.0,
                    height: 1.0,
                },
            },
            adjustments: ColorAdjustments {
                exposure: 0.0,
                contrast: 0.0,
                highlights: 0.0,
                shadows: 0.0,
                warmth: 0.0,
                tint: 0.0,
                saturation: 0.0,
                vibrance: 0.0,
                sharpen: 0.0,
                vignette: 0.0,
            },
        }
    }

    #[test]
    fn test_native_load_and_export_all_modes() {
        let tmp = env::temp_dir();
        let src_path = tmp.join("pixy_rust_test_src.png");

        // Create a rich 600x400 colorful gradient test image
        let mut img = RgbImage::new(600, 400);
        for (x, y, p) in img.enumerate_pixels_mut() {
            *p = image::Rgb([
                ((x * 255) / 600) as u8,
                ((y * 255) / 400) as u8,
                160,
            ]);
        }
        img.save(&src_path).expect("save test src");

        let store = ImageStore::new();
        let meta = load_image_internal(src_path.to_str().unwrap(), &store)
            .expect("load_image_internal failed");
        assert_eq!(meta.width, 600);
        assert_eq!(meta.height, 400);
        assert!(!meta.palette.swatches.is_empty());

        let preview = store.get_preview_bytes(&meta.id).expect("preview bytes");
        assert!(preview.len() > 500, "preview JPEG should be non-empty");

        // 1. Export Pad + Solid White (4:5 @ 1080px JPEG)
        let out_jpg = tmp.join("pixy_rust_test_pad.jpg");
        let res1 = export_image_internal(
            ExportRequest {
                id: meta.id.clone(),
                output_path: out_jpg.to_str().unwrap().into(),
                edits: sample_edits(),
                palette: meta.palette.clone(),
                export: ExportSettings {
                    format: "jpeg".into(),
                    quality: 92,
                    resolution_preset: "ig-1080".into(),
                    suffix: "_ig".into(),
                },
            },
            &store,
        )
        .expect("JPEG pad export failed");
        assert_eq!((res1.width, res1.height), (1080, 1350));
        let dec1 = image::open(&out_jpg).expect("decode exported jpg").to_rgb8();
        assert_eq!(dec1.dimensions(), (1080, 1350));
        // Top-left padding pixel should be bright white
        let corner = dec1.get_pixel(5, 5);
        assert!(corner[0] > 245 && corner[1] > 245 && corner[2] > 245);

        // 2. Export Pad + Blur + 9:16 Story as WebP
        let mut edits_blur = sample_edits();
        edits_blur.frame.aspect_preset = "9:16".into();
        edits_blur.frame.fill_type = "blur".into();
        let out_webp = tmp.join("pixy_rust_test_blur.webp");
        let res2 = export_image_internal(
            ExportRequest {
                id: meta.id.clone(),
                output_path: out_webp.to_str().unwrap().into(),
                edits: edits_blur,
                palette: meta.palette.clone(),
                export: ExportSettings {
                    format: "webp".into(),
                    quality: 90,
                    resolution_preset: "ig-1080".into(),
                    suffix: "_story".into(),
                },
            },
            &store,
        )
        .expect("WebP blur export failed");
        assert_eq!((res2.width, res2.height), (1080, 1920));
        let dec2 = image::open(&out_webp).expect("decode exported webp").to_rgb8();
        assert_eq!(dec2.dimensions(), (1080, 1920));

        // 3. Export Crop + Straighten + Rotate 90 + B&W + Sharpen as PNG
        let mut edits_bw = sample_edits();
        edits_bw.frame.mode = "crop".into();
        edits_bw.frame.aspect_preset = "1:1".into();
        edits_bw.geometry.rotation90 = 90;
        edits_bw.geometry.straighten = 7.5;
        edits_bw.geometry.crop = CropRect {
            x: 0.1,
            y: 0.1,
            width: 0.8,
            height: 0.8,
        };
        edits_bw.adjustments.saturation = -100.0;
        edits_bw.adjustments.sharpen = 35.0;
        edits_bw.adjustments.vignette = 25.0;
        let out_png = tmp.join("pixy_rust_test_bw.png");
        let res3 = export_image_internal(
            ExportRequest {
                id: meta.id.clone(),
                output_path: out_png.to_str().unwrap().into(),
                edits: edits_bw,
                palette: meta.palette.clone(),
                export: ExportSettings {
                    format: "png".into(),
                    quality: 100,
                    resolution_preset: "ig-1080".into(),
                    suffix: "_bw".into(),
                },
            },
            &store,
        )
        .expect("PNG crop+straighten+bw export failed");
        assert_eq!((res3.width, res3.height), (1080, 1080));
        let dec3 = image::open(&out_png).expect("decode exported png").to_rgb8();
        let mid = dec3.get_pixel(540, 540);
        assert!((mid[0] as i16 - mid[1] as i16).abs() <= 1);
        assert!((mid[1] as i16 - mid[2] as i16).abs() <= 1);

        // Cleanup
        store.remove(&meta.id);
        let _ = fs::remove_file(&src_path);
        let _ = fs::remove_file(&out_jpg);
        let _ = fs::remove_file(&out_webp);
        let _ = fs::remove_file(&out_png);
    }

    #[test]
    fn test_24mp_photo_load_speed() {
        let tmp = env::temp_dir();
        let big_jpg = tmp.join("pixy_24mp_bench.jpg");

        // Generate a real 24MP (6000x4000) JPEG on disk
        let raw = vec![128u8; 6000 * 4000 * 3];
        {
            let f = File::create(&big_jpg).expect("create 24mp jpg");
            let mut w = BufWriter::new(f);
            JpegEncoder::new_with_quality(&mut w, 88)
                .encode(&raw, 6000, 4000, ExtendedColorType::Rgb8)
                .expect("encode 24mp");
        }

        let store = ImageStore::new();
        let t0 = Instant::now();
        let meta = load_image_internal(big_jpg.to_str().unwrap(), &store)
            .expect("load 24mp jpg");
        let load_ms = t0.elapsed().as_millis();
        println!("24MP (6000x4000) native load + SIMD 2048px preview took: {}ms", load_ms);
        assert_eq!((meta.width, meta.height), (6000, 4000));
        assert!(
            load_ms < 2500,
            "24MP load should be fast (<2500ms), got {}ms",
            load_ms
        );

        store.remove(&meta.id);
        let _ = fs::remove_file(&big_jpg);
    }
}
