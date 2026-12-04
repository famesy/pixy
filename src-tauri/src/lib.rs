mod image_engine;

use image_engine::{
    export_image_internal, load_image_internal, ExportRequest, ExportResult, ImageStore,
    LoadedImageMeta,
};
use tauri::ipc::Response;
use tauri::State;

#[tauri::command]
async fn load_image(
    path: String,
    store: State<'_, ImageStore>,
) -> Result<LoadedImageMeta, String> {
    let store_ref = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || load_image_internal(&path, &store_ref))
        .await
        .map_err(|e| format!("Worker join error: {e}"))?
}

#[tauri::command]
async fn get_image_preview(id: String, store: State<'_, ImageStore>) -> Result<Response, String> {
    let bytes = store.get_preview_bytes(&id)?;
    Ok(Response::new(bytes))
}

#[tauri::command]
fn release_image(id: String, store: State<'_, ImageStore>) {
    store.remove(&id);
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(ImageStore::new())
        .invoke_handler(tauri::generate_handler![
            load_image,
            get_image_preview,
            release_image,
            export_image
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pixy");
}
