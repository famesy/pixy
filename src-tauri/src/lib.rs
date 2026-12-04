mod image_engine;

use image_engine::{
    export_image_internal, get_or_build_thumb_internal, load_preview_internal,
    read_raw_file_internal, register_images_internal, ExportRequest, ExportResult, ImageStore,
    LoadedPreviewMeta, RegisteredImageMeta,
};
use tauri::http::{header, Response as HttpResponse, StatusCode};
use tauri::ipc::Response;
use tauri::{Manager, State};

#[tauri::command]
async fn register_images(
    paths: Vec<String>,
    store: State<'_, ImageStore>,
) -> Result<Vec<RegisteredImageMeta>, String> {
    let store_ref = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || register_images_internal(paths, &store_ref))
        .await
        .map_err(|e| format!("Worker join error: {e}"))
}

#[tauri::command]
async fn load_preview(
    id: String,
    store: State<'_, ImageStore>,
) -> Result<LoadedPreviewMeta, String> {
    let store_ref = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || load_preview_internal(&id, &store_ref))
        .await
        .map_err(|e| format!("Worker join error: {e}"))?
}

#[tauri::command]
async fn get_preview_rgba(id: String, store: State<'_, ImageStore>) -> Result<Response, String> {
    let bytes = store.get_preview_rgba(&id)?;
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn get_thumbnail(id: String, store: State<'_, ImageStore>) -> Result<Response, String> {
    let store_ref = store.inner().clone();
    let bytes =
        tauri::async_runtime::spawn_blocking(move || get_or_build_thumb_internal(&id, &store_ref))
            .await
            .map_err(|e| format!("Worker join error: {e}"))??;
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn prefetch_preview(id: String, store: State<'_, ImageStore>) -> Result<(), String> {
    let store_ref = store.inner().clone();
    let _ =
        tauri::async_runtime::spawn_blocking(move || load_preview_internal(&id, &store_ref)).await;
    Ok(())
}

#[tauri::command]
fn release_image(id: String, store: State<'_, ImageStore>) {
    store.remove(&id);
}

#[tauri::command]
fn clear_images(store: State<'_, ImageStore>) {
    store.clear();
}

#[tauri::command]
async fn export_image(
    request: ExportRequest,
    store: State<'_, ImageStore>,
) -> Result<ExportResult, String> {
    let store_ref = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || export_image_internal(request, &store_ref))
        .await
        .map_err(|e| format!("Worker join error: {e}"))?
}

fn build_protocol_error(status: StatusCode, msg: &str) -> HttpResponse<Vec<u8>> {
    HttpResponse::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CONTENT_TYPE, "text/plain")
        .body(msg.as_bytes().to_vec())
        .unwrap()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(ImageStore::new())
        .register_asynchronous_uri_scheme_protocol("pixy", |ctx, request, responder| {
            let store = ctx.app_handle().state::<ImageStore>().inner().clone();
            let path = request.uri().path().trim_start_matches('/').to_string();

            tauri::async_runtime::spawn_blocking(move || {
                if let Some(id) = path.strip_prefix("file/") {
                    match read_raw_file_internal(id, &store) {
                        Ok((bytes, mime)) => {
                            let resp = HttpResponse::builder()
                                .status(StatusCode::OK)
                                .header(header::CONTENT_TYPE, mime)
                                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                                .header(header::CACHE_CONTROL, "public, max-age=3600")
                                .body(bytes)
                                .unwrap();
                            responder.respond(resp);
                        }
                        Err(e) => {
                            responder.respond(build_protocol_error(StatusCode::NOT_FOUND, &e))
                        }
                    }
                } else if let Some(id) = path.strip_prefix("thumb/") {
                    match get_or_build_thumb_internal(id, &store) {
                        Ok(bytes) => {
                            let resp = HttpResponse::builder()
                                .status(StatusCode::OK)
                                .header(header::CONTENT_TYPE, "image/jpeg")
                                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                                .header(header::CACHE_CONTROL, "public, max-age=3600")
                                .body(bytes)
                                .unwrap();
                            responder.respond(resp);
                        }
                        Err(e) => {
                            responder.respond(build_protocol_error(StatusCode::NOT_FOUND, &e))
                        }
                    }
                } else {
                    responder.respond(build_protocol_error(
                        StatusCode::NOT_FOUND,
                        "Unknown pixy:// route",
                    ));
                }
            });
        })
        .invoke_handler(tauri::generate_handler![
            register_images,
            load_preview,
            get_preview_rgba,
            get_thumbnail,
            prefetch_preview,
            release_image,
            clear_images,
            export_image
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pixy");
}
