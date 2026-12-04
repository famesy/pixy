import { computeOutputLayout, hexToRgbNormalized, resolveBackgroundColor } from './presets';
import type { EditState, ExtractedPalette, ResolutionPreset } from './types';

const FULLSCREEN_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  // Fullscreen triangle covering clip space (-1..3)
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = vec2(pos.x, 1.0 - pos.y);
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

const BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec2 uTexelSize;
uniform vec2 uDirection;
uniform float uRadius;

void main() {
  // 9-tap separable Gaussian kernel scaled by uRadius
  const float weights[5] = float[](0.22702703, 0.19459459, 0.12162162, 0.05405405, 0.01621622);
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec3 acc = texture(uTex, uv).rgb * weights[0];
  vec2 stepVec = uDirection * uTexelSize * uRadius;
  for (int i = 1; i < 5; i++) {
    vec2 offset = stepVec * float(i);
    acc += texture(uTex, clamp(uv + offset, 0.001, 0.999)).rgb * weights[i];
    acc += texture(uTex, clamp(uv - offset, 0.001, 0.999)).rgb * weights[i];
  }
  fragColor = vec4(acc, 1.0);
}
`;

const COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uImage;
uniform sampler2D uBlurTex;
uniform vec2 uImageSize;
uniform vec2 uCanvasSize;

// Frame & padding uniforms
uniform vec4 uDestRect; // x, y, w, h in normalized canvas coords (top-left origin)
uniform int uFillType; // 0 = solid/auto, 1 = blur
uniform vec3 uBgColor;
uniform float uBlurBrightness; // -0.6..0.4
uniform float uBlurSaturation; // -0.8..0.4
uniform float uCornerRadiusPx;
uniform float uShadowOpacity; // 0..1
uniform float uInnerBorderPx;
uniform vec3 uInnerBorderColor;

// Geometry uniforms
uniform int uRotation90; // 0, 1, 2, 3 (multiples of 90 CW)
uniform float uStraightenRad;
uniform float uStraightenScale;
uniform float uFlipH; // 1.0 or -1.0
uniform float uFlipV; // 1.0 or -1.0
uniform vec4 uCropRect; // x, y, w, h in oriented photo space

// Color adjustment uniforms
uniform int uBypassAdjustments;
uniform float uSplitPos; // < 0.0 disabled; 0.0..1.0 splits left=Before / right=After
uniform float uExposure;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uWarmth;
uniform float uTint;
uniform float uSaturation;
uniform float uVibrance;
uniform float uSharpen;
uniform float uVignette;

// Crop preview mode (dims outside crop area)
uniform int uCropEditMode;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec2 orientedToSourceUv(vec2 uv) {
  // Apply flip
  vec2 p = uv - 0.5;
  p.x *= uFlipH;
  p.y *= uFlipV;

  // Apply straighten rotation around center in aspect-correct space
  float orientedW = (uRotation90 == 1 || uRotation90 == 3) ? uImageSize.y : uImageSize.x;
  float orientedH = (uRotation90 == 1 || uRotation90 == 3) ? uImageSize.x : uImageSize.y;
  float aspect = orientedW / max(1.0, orientedH);

  if (abs(uStraightenRad) > 0.0001) {
    vec2 ap = vec2(p.x * aspect, p.y);
    float c = cos(-uStraightenRad);
    float s = sin(-uStraightenRad);
    vec2 rp = vec2(ap.x * c - ap.y * s, ap.x * s + ap.y * c) / max(1.0, uStraightenScale);
    p = vec2(rp.x / aspect, rp.y);
  }

  vec2 oUv = p + 0.5;

  // Map oriented UV back to raw texture UV (inverse of CW rotation)
  if (uRotation90 == 1) {
    return vec2(oUv.y, 1.0 - oUv.x);
  } else if (uRotation90 == 2) {
    return vec2(1.0 - oUv.x, 1.0 - oUv.y);
  } else if (uRotation90 == 3) {
    return vec2(1.0 - oUv.y, oUv.x);
  }
  return oUv;
}

vec3 applyColorPipeline(vec3 col, vec2 localUv) {
  if (uBypassAdjustments == 1) {
    return col;
  }

  // 1. Exposure (EV stops)
  col *= exp2(uExposure);

  // 2. Warmth & Tint
  col.r *= 1.0 + uWarmth * 0.18 + uTint * 0.06;
  col.g *= 1.0 - uTint * 0.12;
  col.b *= 1.0 - uWarmth * 0.18 + uTint * 0.06;
  col = max(col, vec3(0.0));

  // 3. Shadows & Highlights
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float shadowMask = pow(1.0 - smoothstep(0.0, 0.62, luma), 1.4);
  float highlightMask = pow(smoothstep(0.38, 1.0, luma), 1.4);
  float toneShift = uShadows * 0.42 * shadowMask + uHighlights * 0.42 * highlightMask;
  col = clamp(col + vec3(toneShift), 0.0, 1.5);

  // 4. Contrast (smooth curve around mid-gray)
  float contrastFactor = (uContrast >= 0.0)
    ? (1.0 + uContrast * 0.9)
    : (1.0 + uContrast * 0.65);
  col = (col - 0.5) * contrastFactor + 0.5;
  col = clamp(col, 0.0, 1.0);

  // 5. Vibrance (protects already-saturated pixels)
  float maxC = max(col.r, max(col.g, col.b));
  float minC = min(col.r, min(col.g, col.b));
  float satCurr = maxC - minC;
  float luma2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float vibAmt = uVibrance * (1.0 - satCurr) * 0.85;
  col = mix(vec3(luma2), col, 1.0 + vibAmt);

  // 6. Saturation
  float luma3 = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma3), col, 1.0 + uSaturation);
  col = clamp(col, 0.0, 1.0);

  // 7. Vignette (relative to photo frame)
  if (uVignette > 0.001) {
    vec2 d = (localUv - 0.5) * vec2(1.45, 1.45);
    float dist = dot(d, d);
    float vig = 1.0 - smoothstep(0.35, 1.55, dist) * uVignette * 0.78;
    col *= vig;
  }

  return clamp(col, 0.0, 1.0);
}

vec3 samplePhoto(vec2 orientedUv, vec2 localUv, bool bypass) {
  vec2 srcUv = orientedToSourceUv(orientedUv);
  vec3 center = texture(uImage, clamp(srcUv, 0.0, 1.0)).rgb;

  // Unsharp mask sharpen
  if (!bypass && uSharpen > 0.001) {
    vec2 px = 1.0 / max(uImageSize, vec2(1.0));
    vec3 blur = (
      texture(uImage, clamp(srcUv + vec2(px.x, 0.0), 0.0, 1.0)).rgb +
      texture(uImage, clamp(srcUv - vec2(px.x, 0.0), 0.0, 1.0)).rgb +
      texture(uImage, clamp(srcUv + vec2(0.0, px.y), 0.0, 1.0)).rgb +
      texture(uImage, clamp(srcUv - vec2(0.0, px.y), 0.0, 1.0)).rgb
    ) * 0.25;
    center = clamp(center + (center - blur) * (uSharpen * 1.45), 0.0, 1.0);
  }

  if (bypass) {
    return center;
  }
  return applyColorPipeline(center, localUv);
}

vec3 sampleBackground(vec2 uv) {
  if (uFillType == 1) {
    // Cover-fit blurred image in canvas
    float orientedW = (uRotation90 == 1 || uRotation90 == 3) ? uImageSize.y : uImageSize.x;
    float orientedH = (uRotation90 == 1 || uRotation90 == 3) ? uImageSize.x : uImageSize.y;
    float imgAspect = orientedW / max(1.0, orientedH);
    float canvasAspect = uCanvasSize.x / max(1.0, uCanvasSize.y);

    vec2 centered = uv - 0.5;
    if (canvasAspect > imgAspect) {
      centered.y *= imgAspect / canvasAspect;
    } else {
      centered.x *= canvasAspect / imgAspect;
    }
    vec2 oUv = clamp(centered + 0.5, 0.0, 1.0);
    vec2 srcUv = orientedToSourceUv(oUv);
    // Slight inset to hide any edge clamp artifacts
    vec2 blurUv = clamp(srcUv * 0.96 + 0.02, 0.005, 0.995);
    vec3 bg = texture(uBlurTex, blurUv).rgb;

    // Apply brightness & saturation to blurred background
    float luma = dot(bg, vec3(0.2126, 0.7152, 0.0722));
    bg = mix(vec3(luma), bg, 1.0 + uBlurSaturation);
    bg = clamp(bg + vec3(uBlurBrightness), 0.0, 1.0);
    return bg;
  }
  return uBgColor;
}

void main() {
  bool isBeforeSide = (uBypassAdjustments == 1) || (uSplitPos >= 0.0 && vUv.x < uSplitPos);

  // Crop editing mode: render full oriented photo with dimmed outside region
  if (uCropEditMode == 1) {
    vec3 col = samplePhoto(vUv, vUv, isBeforeSide);
    bool inside =
      vUv.x >= uCropRect.x &&
      vUv.x <= uCropRect.x + uCropRect.z &&
      vUv.y >= uCropRect.y &&
      vUv.y <= uCropRect.y + uCropRect.w;
    if (!inside) {
      col *= 0.32;
    }
    fragColor = vec4(col, 1.0);
    return;
  }

  vec3 bg = sampleBackground(vUv);

  // Convert pixel coordinate relative to destination rect center
  vec2 pxPos = vUv * uCanvasSize;
  vec2 rectMin = uDestRect.xy * uCanvasSize;
  vec2 rectSize = uDestRect.zw * uCanvasSize;
  vec2 rectCenter = rectMin + rectSize * 0.5;
  vec2 halfSize = rectSize * 0.5;

  float clampedRadius = min(uCornerRadiusPx, min(halfSize.x, halfSize.y));
  float dist = sdRoundedBox(pxPos - rectCenter, halfSize, clampedRadius);

  // Soft realistic drop shadow behind framed photo
  if (uShadowOpacity > 0.001 && dist > -1.0) {
    float minDim = min(uCanvasSize.x, uCanvasSize.y);
    float shadowSpread = max(6.0, minDim * 0.032);
    vec2 shadowOffset = vec2(0.0, minDim * 0.012);
    float sDist = sdRoundedBox(pxPos - rectCenter - shadowOffset, halfSize, clampedRadius);
    float shadowAlpha = exp(-max(sDist, 0.0) * 2.4 / shadowSpread) * uShadowOpacity * 0.58;
    bg = mix(bg, vec3(0.0), clamp(shadowAlpha, 0.0, 0.75));
  }

  // Analytical anti-aliased edge mask for the framed photo
  float mask = 1.0 - smoothstep(-0.65, 0.65, dist);
  if (mask <= 0.001) {
    fragColor = vec4(bg, 1.0);
    return;
  }

  vec2 localUv = clamp((pxPos - rectMin) / max(rectSize, vec2(1.0)), 0.0, 1.0);
  vec2 orientedUv = uCropRect.xy + localUv * uCropRect.zw;
  vec3 photoCol = samplePhoto(orientedUv, localUv, isBeforeSide);

  // Optional crisp inner border frame
  if (uInnerBorderPx > 0.5) {
    float innerDist = sdRoundedBox(
      pxPos - rectCenter,
      max(halfSize - vec2(uInnerBorderPx), vec2(1.0)),
      max(0.0, clampedRadius - uInnerBorderPx)
    );
    float borderMix = smoothstep(-0.5, 0.5, innerDist);
    photoCol = mix(photoCol, uInnerBorderColor, borderMix);
  }

  vec3 finalCol = mix(bg, photoCol, mask);
  fragColor = vec4(finalCol, 1.0);
}
`;

export interface RenderOptions {
  edits: EditState;
  palette: ExtractedPalette;
  resolutionPreset?: ResolutionPreset;
  bypassAdjustments?: boolean;
  /** -1 = off; 0..1 = Before (left) / After (right) split divider position */
  splitPosition?: number;
  cropEditMode?: boolean;
  canvasWidth: number;
  canvasHeight: number;
}

export class PixyWebGLRenderer {
  private canvas: HTMLCanvasElement | OffscreenCanvas;
  private gl: WebGL2RenderingContext;
  private compositeProgram: WebGLProgram;
  private blurProgram: WebGLProgram;
  private vao: WebGLVertexArrayObject;

  private imageTexture: WebGLTexture;
  private imageWidth = 1;
  private imageHeight = 1;

  // Ping-pong blur FBOs
  private blurFboA: WebGLFramebuffer;
  private blurTexA: WebGLTexture;
  private blurFboB: WebGLFramebuffer;
  private blurTexB: WebGLTexture;
  private blurSize = 256;
  private lastBlurRadius = -1;
  private blurDirty = true;

  private compositeUniforms: Record<string, WebGLUniformLocation | null> = {};
  private blurUniforms: Record<string, WebGLUniformLocation | null> = {};

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      throw new Error('WebGL2 is not supported on this GPU/WebView.');
    }
    this.gl = gl;

    this.compositeProgram = this.createProgram(FULLSCREEN_VERT, COMPOSITE_FRAG);
    this.blurProgram = this.createProgram(FULLSCREEN_VERT, BLUR_FRAG);

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('Failed to create VAO');
    this.vao = vao;

    this.imageTexture = this.createTexture(gl.LINEAR, gl.CLAMP_TO_EDGE);

    const fboA = this.createBlurTarget(this.blurSize);
    this.blurFboA = fboA.fbo;
    this.blurTexA = fboA.tex;

    const fboB = this.createBlurTarget(this.blurSize);
    this.blurFboB = fboB.fbo;
    this.blurTexB = fboB.tex;

    this.cacheUniforms();
  }

  private compileShader(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Failed to allocate shader');
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Shader compile error: ${log}`);
    }
    return shader;
  }

  private createProgram(vertSrc: string, fragSrc: string): WebGLProgram {
    const gl = this.gl;
    const vs = this.compileShader(gl.VERTEX_SHADER, vertSrc);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fragSrc);
    const prog = gl.createProgram();
    if (!prog) throw new Error('Failed to allocate program');
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      throw new Error(`Program link error: ${log}`);
    }
    return prog;
  }

  private createTexture(filter: number, wrap: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to allocate texture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return tex;
  }

  private createBlurTarget(size: number): {
    fbo: WebGLFramebuffer;
    tex: WebGLTexture;
  } {
    const gl = this.gl;
    const tex = this.createTexture(gl.LINEAR, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      size,
      size,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null
    );

    const fbo = gl.createFramebuffer();
    if (!fbo) throw new Error('Failed to create FBO');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex };
  }

  private cacheUniforms(): void {
    const gl = this.gl;
    const cNames = [
      'uImage',
      'uBlurTex',
      'uImageSize',
      'uCanvasSize',
      'uDestRect',
      'uFillType',
      'uBgColor',
      'uBlurBrightness',
      'uBlurSaturation',
      'uCornerRadiusPx',
      'uShadowOpacity',
      'uInnerBorderPx',
      'uInnerBorderColor',
      'uRotation90',
      'uStraightenRad',
      'uStraightenScale',
      'uFlipH',
      'uFlipV',
      'uCropRect',
      'uBypassAdjustments',
      'uSplitPos',
      'uExposure',
      'uContrast',
      'uHighlights',
      'uShadows',
      'uWarmth',
      'uTint',
      'uSaturation',
      'uVibrance',
      'uSharpen',
      'uVignette',
      'uCropEditMode',
    ];
    for (const name of cNames) {
      this.compositeUniforms[name] = gl.getUniformLocation(this.compositeProgram, name);
    }

    const bNames = ['uTex', 'uTexelSize', 'uDirection', 'uRadius'];
    for (const name of bNames) {
      this.blurUniforms[name] = gl.getUniformLocation(this.blurProgram, name);
    }
  }

  uploadImage(source: ImageBitmap | HTMLImageElement | HTMLCanvasElement): void {
    const gl = this.gl;
    this.imageWidth = source.width;
    this.imageHeight = source.height;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.blurDirty = true;
  }

  /**
   * Direct zero-decode raw RGBA8 texture upload from Rust IPC (no JPEG re-encode or browser decode).
   */
  uploadRgba(rgba: Uint8Array, width: number, height: number): void {
    const gl = this.gl;
    this.imageWidth = width;
    this.imageHeight = height;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      rgba
    );
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.blurDirty = true;
  }

  private updateBlurTexture(radius: number): void {
    const gl = this.gl;
    const scaledRadius = Math.max(1, radius * 0.22);

    gl.useProgram(this.blurProgram);
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, this.blurSize, this.blurSize);
    gl.uniform2f(
      this.blurUniforms.uTexelSize,
      1.0 / this.blurSize,
      1.0 / this.blurSize
    );
    gl.uniform1i(this.blurUniforms.uTex, 0);

    // 2 ping-pong separable Gaussian passes for rich, smooth IG backdrop blur
    for (let pass = 0; pass < 2; pass++) {
      const passRadius = pass === 0 ? scaledRadius * 0.65 : scaledRadius;

      // Horizontal -> FBO B
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboB);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, pass === 0 ? this.imageTexture : this.blurTexA);
      gl.uniform2f(this.blurUniforms.uDirection, 1.0, 0.0);
      gl.uniform1f(this.blurUniforms.uRadius, passRadius);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Vertical -> FBO A
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboA);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.blurTexB);
      gl.uniform2f(this.blurUniforms.uDirection, 0.0, 1.0);
      gl.uniform1f(this.blurUniforms.uRadius, passRadius);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.lastBlurRadius = radius;
    this.blurDirty = false;
  }

  render(options: RenderOptions): void {
    const gl = this.gl;
    const {
      edits,
      palette,
      canvasWidth,
      canvasHeight,
      bypassAdjustments = false,
      splitPosition = -1,
      cropEditMode = false,
    } = options;

    const w = Math.max(1, Math.round(canvasWidth));
    const h = Math.max(1, Math.round(canvasHeight));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const isPadMode = edits.frame.mode === 'pad' || edits.frame.mode === 'pad-crop';
    const needsBlur = !cropEditMode && isPadMode && edits.frame.fillType === 'blur';
    if (needsBlur && (this.blurDirty || Math.abs(this.lastBlurRadius - edits.frame.blurRadius) > 0.25)) {
      this.updateBlurTexture(edits.frame.blurRadius);
    }

    const layout = computeOutputLayout(
      this.imageWidth,
      this.imageHeight,
      edits,
      options.resolutionPreset ?? 'ig-1440'
    );

    const rotIdx = (edits.geometry.rotation90 / 90) & 3;
    const straightenRad = (edits.geometry.straighten * Math.PI) / 180;
    // Auto-scale on straighten so corners never expose empty wedges
    const orientedAspect = layout.orientedWidth / Math.max(1, layout.orientedHeight);
    const absA = Math.abs(straightenRad);
    const sinA = Math.sin(absA);
    const cosA = Math.cos(absA);
    const straightenScale =
      absA > 0.0001
        ? Math.max(cosA + sinA * orientedAspect, cosA + sinA / orientedAspect)
        : 1.0;

    const bgHex = resolveBackgroundColor(edits.frame, palette);
    const [bgR, bgG, bgB] = hexToRgbNormalized(bgHex);
    const [ibR, ibG, ibB] = hexToRgbNormalized(edits.frame.innerBorderColor);

    const destMinPx = Math.min(layout.destRect.width * w, layout.destRect.height * h);
    const cornerRadiusPx = isPadMode
      ? (edits.frame.cornerRadius / 100) * destMinPx
      : 0;
    const innerBorderPx = isPadMode
      ? (edits.frame.innerBorderWidth / 1080) * Math.min(w, h)
      : 0;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.compositeProgram);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTexture);
    gl.uniform1i(this.compositeUniforms.uImage, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.blurTexA);
    gl.uniform1i(this.compositeUniforms.uBlurTex, 1);

    gl.uniform2f(this.compositeUniforms.uImageSize, this.imageWidth, this.imageHeight);
    gl.uniform2f(this.compositeUniforms.uCanvasSize, w, h);

    gl.uniform4f(
      this.compositeUniforms.uDestRect,
      layout.destRect.x,
      layout.destRect.y,
      layout.destRect.width,
      layout.destRect.height
    );
    gl.uniform1i(this.compositeUniforms.uFillType, needsBlur ? 1 : 0);
    gl.uniform3f(this.compositeUniforms.uBgColor, bgR, bgG, bgB);
    gl.uniform1f(
      this.compositeUniforms.uBlurBrightness,
      edits.frame.blurBrightness / 100
    );
    gl.uniform1f(
      this.compositeUniforms.uBlurSaturation,
      edits.frame.blurSaturation / 100
    );
    gl.uniform1f(this.compositeUniforms.uCornerRadiusPx, cornerRadiusPx);
    gl.uniform1f(
      this.compositeUniforms.uShadowOpacity,
      isPadMode ? edits.frame.shadowOpacity / 100 : 0
    );
    gl.uniform1f(this.compositeUniforms.uInnerBorderPx, innerBorderPx);
    gl.uniform3f(this.compositeUniforms.uInnerBorderColor, ibR, ibG, ibB);

    gl.uniform1i(this.compositeUniforms.uRotation90, rotIdx);
    gl.uniform1f(this.compositeUniforms.uStraightenRad, straightenRad);
    gl.uniform1f(this.compositeUniforms.uStraightenScale, straightenScale);
    gl.uniform1f(this.compositeUniforms.uFlipH, edits.geometry.flipH ? -1.0 : 1.0);
    gl.uniform1f(this.compositeUniforms.uFlipV, edits.geometry.flipV ? -1.0 : 1.0);
    gl.uniform4f(
      this.compositeUniforms.uCropRect,
      edits.geometry.crop.x,
      edits.geometry.crop.y,
      edits.geometry.crop.width,
      edits.geometry.crop.height
    );

    const adj = edits.adjustments;
    gl.uniform1i(this.compositeUniforms.uBypassAdjustments, bypassAdjustments ? 1 : 0);
    gl.uniform1f(this.compositeUniforms.uSplitPos, splitPosition);
    gl.uniform1f(this.compositeUniforms.uExposure, adj.exposure);
    gl.uniform1f(this.compositeUniforms.uContrast, adj.contrast / 100);
    gl.uniform1f(this.compositeUniforms.uHighlights, adj.highlights / 100);
    gl.uniform1f(this.compositeUniforms.uShadows, adj.shadows / 100);
    gl.uniform1f(this.compositeUniforms.uWarmth, adj.warmth / 100);
    gl.uniform1f(this.compositeUniforms.uTint, adj.tint / 100);
    gl.uniform1f(this.compositeUniforms.uSaturation, adj.saturation / 100);
    gl.uniform1f(this.compositeUniforms.uVibrance, adj.vibrance / 100);
    gl.uniform1f(this.compositeUniforms.uSharpen, adj.sharpen / 100);
    gl.uniform1f(this.compositeUniforms.uVignette, adj.vignette / 100);

    gl.uniform1i(this.compositeUniforms.uCropEditMode, cropEditMode ? 1 : 0);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.imageTexture);
    gl.deleteTexture(this.blurTexA);
    gl.deleteTexture(this.blurTexB);
    gl.deleteFramebuffer(this.blurFboA);
    gl.deleteFramebuffer(this.blurFboB);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.compositeProgram);
    gl.deleteProgram(this.blurProgram);
  }
}
