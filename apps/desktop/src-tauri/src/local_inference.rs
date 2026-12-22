//! Privileged bridge to the bundled local inference worker and model command.
//!
//! The webview never receives the worker port or bearer token. It gets the
//! native model-command result, progress frames, and the raw chat HTTP body
//! bytes over a Tauri channel. This module owns the one worker process for the
//! app, serializes model switches and generations, and registers cancellable
//! requests per originating webview.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex as StdMutex,
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{ipc::Channel, AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_http::reqwest;
use tokio::{
    io::{AsyncBufRead, AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::{mpsc, Mutex, Notify},
    time::timeout,
};

const PROTOCOL_VERSION: u64 = 1;
const MAX_READY_BYTES: usize = 64 * 1024;
const MAX_MODEL_FRAME_BYTES: usize = 1024 * 1024;
const MAX_MODEL_REQUEST_BYTES: usize = 64 * 1024;
const MAX_CHAT_CHUNK_BYTES: usize = 1024;

const STARTUP_TIMEOUT: Duration = Duration::from_secs(10);
const HEALTH_TIMEOUT: Duration = Duration::from_secs(5);
const SHUTDOWN_GRACE: Duration = Duration::from_secs(2);
const MODEL_CANCEL_GRACE: Duration = Duration::from_secs(8);
const CHAT_CANCEL_GRACE: Duration = Duration::from_secs(30);
const EXIT_WAIT: Duration = Duration::from_secs(2);
const SWITCH_RETRY: Duration = Duration::from_millis(250);
const SWITCH_RETRIES: u8 = 4;

/// A serializable command rejection. Messages never contain the worker token.
#[derive(Debug, Clone, Serialize)]
pub struct BridgeError {
    code: String,
    message: String,
}

impl BridgeError {
    fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }

    fn unavailable() -> Self {
        Self::new("unavailable", "Local inference is unavailable.")
    }

    fn invalid_request(message: impl Into<String>) -> Self {
        Self::new("invalid_request", message)
    }

    fn aborted() -> Self {
        Self::new("aborted", "The request was cancelled.")
    }

    fn busy() -> Self {
        Self::new("busy", "The model is in use.")
    }
}

/// Process-wide local inference state. One worker is scoped to the app.
pub struct LocalInference {
    inner: Arc<InferenceInner>,
}

impl LocalInference {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .build()
            .expect("the fixed loopback HTTP client must build");
        Self {
            inner: Arc::new(InferenceInner {
                client,
                worker: Mutex::new(None),
                chat: Mutex::new(()),
                operations: StdMutex::new(HashMap::new()),
            }),
        }
    }

    /// Cancel work owned by a webview before navigation or destruction.
    pub fn cancel_webview(&self, label: &str) {
        for operation in self.inner.operations_for(label) {
            tauri::async_runtime::spawn(async move {
                cancel_operation(&operation).await;
            });
        }
    }

    /// Stop processes and streams on application exit. Every wait is bounded.
    pub async fn shutdown(&self) {
        let operations = self.inner.all_operations();
        for operation in &operations {
            operation.request_cancel();
        }
        let _ = timeout(EXIT_WAIT, async {
            for operation in &operations {
                operation.wait_done().await;
            }
        })
        .await;
        let _ = timeout(EXIT_WAIT, self.inner.reset_worker()).await;
    }
}

impl Default for LocalInference {
    fn default() -> Self {
        Self::new()
    }
}

struct InferenceInner {
    client: reqwest::Client,
    worker: Mutex<Option<Worker>>,
    /// Held for a model switch and the whole streamed generation.
    chat: Mutex<()>,
    operations: StdMutex<HashMap<(String, String), Arc<Operation>>>,
}

impl InferenceInner {
    fn operations(&self) -> std::sync::MutexGuard<'_, HashMap<(String, String), Arc<Operation>>> {
        self.operations
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }

    fn register(
        self: &Arc<Self>,
        label: &str,
        request_id: &str,
        operation: Arc<Operation>,
    ) -> Result<Registration, BridgeError> {
        let key = (label.to_owned(), request_id.to_owned());
        let mut operations = self.operations();
        if operations.contains_key(&key) {
            return Err(BridgeError::new(
                "duplicate_request",
                "Duplicate request ID.",
            ));
        }
        operations.insert(key.clone(), Arc::clone(&operation));
        Ok(Registration {
            inner: Arc::clone(self),
            key,
            operation,
        })
    }

    fn operation(&self, label: &str, request_id: &str) -> Option<Arc<Operation>> {
        self.operations()
            .get(&(label.to_owned(), request_id.to_owned()))
            .cloned()
    }

    fn operations_for(&self, label: &str) -> Vec<Arc<Operation>> {
        self.operations()
            .iter()
            .filter(|((owner, _), _)| owner == label)
            .map(|(_, operation)| Arc::clone(operation))
            .collect()
    }

    fn all_operations(&self) -> Vec<Arc<Operation>> {
        self.operations().values().map(Arc::clone).collect()
    }

    fn finish(&self, key: &(String, String), operation: &Arc<Operation>) {
        operation.finish();
        let mut operations = self.operations();
        if operations
            .get(key)
            .is_some_and(|current| Arc::ptr_eq(current, operation))
        {
            operations.remove(key);
        }
    }

    async fn worker_connection(&self, paths: &Paths) -> Result<Connection, BridgeError> {
        let mut worker = self.worker.lock().await;
        if let Some(current) = worker.as_mut() {
            if current.is_alive() {
                return Ok(current.connection());
            }
            if let Some(dead) = worker.take() {
                dead.close().await;
            }
        }
        let started = Worker::start(paths, &self.client).await?;
        let connection = started.connection();
        *worker = Some(started);
        Ok(connection)
    }

    /// The live worker connection without starting a worker. Returns None
    /// when no worker is running or the stored worker has exited.
    async fn worker_connection_if_alive(&self) -> Option<Connection> {
        let mut worker = self.worker.lock().await;
        let current = worker.as_mut()?;
        if !current.is_alive() {
            return None;
        }
        Some(current.connection())
    }

    async fn reset_worker(&self) {
        if let Some(worker) = self.worker.lock().await.take() {
            worker.close().await;
        }
    }
}

/// Removes a completed request from its window registry.
struct Registration {
    inner: Arc<InferenceInner>,
    key: (String, String),
    operation: Arc<Operation>,
}

impl Drop for Registration {
    fn drop(&mut self) {
        self.inner.finish(&self.key, &self.operation);
    }
}

/// Cancellation token for one registered invocation.
#[derive(Default)]
struct Operation {
    chat: bool,
    cancelled: AtomicBool,
    cancel_notify: Notify,
    done: AtomicBool,
    done_notify: Notify,
}

impl Operation {
    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    fn request_cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.cancel_notify.notify_waiters();
        self.cancel_notify.notify_one();
    }

    async fn wait_cancelled(&self) {
        while !self.is_cancelled() {
            self.cancel_notify.notified().await;
        }
    }

    fn finish(&self) {
        self.done.store(true, Ordering::SeqCst);
        self.done_notify.notify_waiters();
        self.done_notify.notify_one();
    }

    async fn wait_done(&self) {
        while !self.done.load(Ordering::SeqCst) {
            self.done_notify.notified().await;
        }
    }
}

async fn cancel_operation(operation: &Operation) {
    operation.request_cancel();
    // The invocation task owns the child and reaps it within this window.
    let grace = if operation.chat {
        CHAT_CANCEL_GRACE
    } else {
        MODEL_CANCEL_GRACE
    };
    let _ = timeout(grace, operation.wait_done()).await;
}

#[cfg(unix)]
fn terminate(pid: u32) {
    if pid != 0 && pid <= libc::pid_t::MAX as u32 {
        // Called only by the task that owns the unreaped child.
        unsafe {
            libc::kill(pid as libc::pid_t, libc::SIGTERM);
        }
    }
}

#[cfg(not(unix))]
fn terminate(_pid: u32) {}

struct Paths {
    inference: PathBuf,
    models: PathBuf,
    worker: PathBuf,
    bundle: PathBuf,
    store: PathBuf,
}

fn resource_paths(app: &AppHandle) -> Result<Paths, BridgeError> {
    let resources = app
        .path()
        .resource_dir()
        .map_err(|_| BridgeError::unavailable())?;
    let inference = resources.join("inference");
    let store = app
        .path()
        .app_data_dir()
        .map_err(|_| BridgeError::new("store_unavailable", "The model store is unavailable."))?
        .join("inference")
        .join("models");
    Ok(Paths {
        models: inference.join("abrys-models"),
        worker: inference.join("abrys-worker"),
        bundle: inference.join("mlx-swift_Cmlx.bundle"),
        inference,
        store,
    })
}

fn checked_paths(app: &AppHandle) -> Result<Paths, BridgeError> {
    if !cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        return Err(BridgeError::unavailable());
    }
    let paths = resource_paths(app)?;
    if paths.models.is_file() && paths.worker.is_file() && paths.bundle.is_dir() {
        Ok(paths)
    } else {
        Err(BridgeError::unavailable())
    }
}

fn prepare_store(path: &Path) -> Result<(), BridgeError> {
    let unavailable = || BridgeError::new("store_unavailable", "The model store is unusable.");
    if !path.is_absolute() {
        return Err(unavailable());
    }
    std::fs::create_dir_all(path).map_err(|_| unavailable())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = std::fs::metadata(path)
            .map_err(|_| unavailable())?
            .permissions();
        permissions.set_mode(0o700);
        std::fs::set_permissions(path, permissions).map_err(|_| unavailable())?;
    }
    Ok(())
}

async fn ensure_store(paths: &Paths) -> Result<(), BridgeError> {
    let store = paths.store.clone();
    tauri::async_runtime::spawn_blocking(move || prepare_store(&store))
        .await
        .map_err(|_| {
            BridgeError::new(
                "store_unavailable",
                "The model store could not be prepared.",
            )
        })?
}

fn validate_request_id(request_id: &str) -> Result<(), BridgeError> {
    let valid = (1..=128).contains(&request_id.len())
        && request_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b':'));
    if valid {
        Ok(())
    } else {
        Err(BridgeError::invalid_request("Invalid request ID."))
    }
}

fn validate_model_id(model: &str) -> Result<(), BridgeError> {
    let valid = (1..=128).contains(&model.len())
        && model
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
    if valid {
        Ok(())
    } else {
        Err(BridgeError::new("invalid_model", "Invalid model ID."))
    }
}

fn send_event(events: &Channel<Value>, value: Value) -> Result<(), BridgeError> {
    events
        .send(value)
        .map_err(|_| BridgeError::new("channel_closed", "The event channel is closed."))
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeModelRequest {
    command: String,
    #[serde(default)]
    store_root: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    query: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    recommendation: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    quantization: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_download_bytes: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    repository: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    revision: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    model_id: Option<String>,
}

fn native_model_request(value: &Value, store: &Path) -> Result<NativeModelRequest, BridgeError> {
    let object = value
        .as_object()
        .ok_or_else(|| BridgeError::invalid_request("Invalid local model request."))?;
    let command = object
        .get("command")
        .and_then(Value::as_str)
        .ok_or_else(|| BridgeError::invalid_request("Unsupported local model command."))?;
    let allowed: &[&str] = match command {
        "list" => &["command"],
        "search" => &[
            "command",
            "query",
            "recommendation",
            "quantization",
            "maxDownloadBytes",
        ],
        "install" => &["command", "repository", "revision"],
        _ => {
            return Err(BridgeError::invalid_request(
                "Unsupported local model command.",
            ))
        }
    };
    if object.keys().any(|key| !allowed.contains(&key.as_str())) {
        return Err(BridgeError::invalid_request(format!(
            "The {command} command does not accept these fields."
        )));
    }
    let mut native: NativeModelRequest = serde_json::from_value(value.clone())
        .map_err(|_| BridgeError::invalid_request("Invalid local model request."))?;
    native.command = command.to_owned();
    native.store_root = store
        .to_str()
        .ok_or_else(|| BridgeError::new("store_unavailable", "The model store path is invalid."))?
        .to_owned();
    Ok(native)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReadyFrame {
    r#type: String,
    protocol_version: u64,
    port: u16,
}

fn parse_ready_frame(line: &[u8]) -> Result<u16, BridgeError> {
    let frame: ReadyFrame = serde_json::from_slice(line).map_err(|_| {
        BridgeError::new(
            "worker_readiness_invalid",
            "The worker readiness frame is invalid.",
        )
    })?;
    if frame.r#type != "ready" || frame.protocol_version != PROTOCOL_VERSION || frame.port == 0 {
        return Err(BridgeError::new(
            "worker_readiness_invalid",
            "The worker readiness frame is invalid.",
        ));
    }
    Ok(frame.port)
}

/// Read one bounded line. A trailing partial line at EOF is an error.
async fn read_limited_line<R>(reader: &mut R, maximum: usize) -> Result<Option<Vec<u8>>, ()>
where
    R: AsyncBufRead + Unpin,
{
    let mut line = Vec::new();
    let read = reader
        .take(maximum as u64 + 1)
        .read_until(b'\n', &mut line)
        .await
        .map_err(|_| ())?;
    if read == 0 {
        return Ok(None);
    }
    if !line.ends_with(b"\n") {
        return Err(());
    }
    line.pop();
    if line.len() > maximum {
        return Err(());
    }
    if line.last() == Some(&b'\r') {
        line.pop();
    }
    Ok(Some(line))
}

async fn drain<R>(mut reader: R)
where
    R: AsyncRead + Unpin,
{
    let _ = tokio::io::copy(&mut reader, &mut tokio::io::sink()).await;
}

async fn wait_or_kill(child: &mut Child) -> Option<std::process::ExitStatus> {
    match timeout(SHUTDOWN_GRACE, child.wait()).await {
        Ok(Ok(status)) => Some(status),
        _ => {
            let _ = child.start_kill();
            timeout(SHUTDOWN_GRACE, child.wait())
                .await
                .ok()
                .and_then(Result::ok)
        }
    }
}

/// SIGTERM an unreaped child owned by the calling task.
fn terminate_child(child: &mut Child) {
    if let Some(pid) = child.id() {
        terminate(pid);
    }
}

async fn drain_lines(lines: &mut mpsc::Receiver<Result<Vec<u8>, ()>>) {
    let _ = timeout(SHUTDOWN_GRACE, async {
        while lines.recv().await.is_some() {}
    })
    .await;
}

struct Connection {
    port: u16,
    token: String,
}

struct Worker {
    child: Child,
    stdin: Option<ChildStdin>,
    connection: Connection,
}

impl Worker {
    async fn start(paths: &Paths, client: &reqwest::Client) -> Result<Self, BridgeError> {
        let spawned =
            || BridgeError::new("worker_spawn_failed", "The worker could not be started.");
        let mut child = Command::new(&paths.worker)
            .current_dir(&paths.inference)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| spawned())?;
        let mut stdin = child.stdin.take().ok_or_else(spawned)?;
        let stdout = child.stdout.take().ok_or_else(spawned)?;
        let stderr = child.stderr.take().ok_or_else(spawned)?;
        tauri::async_runtime::spawn(drain(stderr));

        let token = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let mut handshake = serde_json::to_vec(&json!({
            "protocolVersion": PROTOCOL_VERSION,
            "token": token,
            "storeRoot": paths.store.to_string_lossy(),
        }))
        .map_err(|_| spawned())?;
        handshake.push(b'\n');
        timeout(Duration::from_secs(5), async {
            stdin.write_all(&handshake).await?;
            stdin.flush().await
        })
        .await
        .map_err(|_| spawned())?
        .map_err(|_| spawned())?;

        let mut reader = BufReader::new(stdout);
        let port = match timeout(
            STARTUP_TIMEOUT,
            read_limited_line(&mut reader, MAX_READY_BYTES),
        )
        .await
        {
            Ok(Ok(Some(line))) => parse_ready_frame(&line)?,
            Ok(Ok(None)) => {
                return Err(BridgeError::new(
                    "worker_exited",
                    "The worker exited before it became ready.",
                ))
            }
            Ok(Err(())) => {
                return Err(BridgeError::new(
                    "worker_readiness_invalid",
                    "The worker readiness frame is invalid.",
                ))
            }
            Err(_) => {
                return Err(BridgeError::new(
                    "worker_start_timeout",
                    "The worker did not become ready in time.",
                ))
            }
        };
        let connection = Connection { port, token };
        match timeout(HEALTH_TIMEOUT, check_health(client, &connection)).await {
            Ok(result) => result?,
            Err(_) => {
                return Err(BridgeError::new(
                    "worker_health_timeout",
                    "The worker health check timed out.",
                ))
            }
        }
        tauri::async_runtime::spawn(drain(reader));

        Ok(Self {
            child,
            stdin: Some(stdin),
            connection,
        })
    }

    fn connection(&self) -> Connection {
        Connection {
            port: self.connection.port,
            token: self.connection.token.clone(),
        }
    }

    fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    async fn close(mut self) {
        self.stdin.take();
        if timeout(SHUTDOWN_GRACE, self.child.wait()).await.is_err() {
            terminate(self.child.id().unwrap_or(0));
            if timeout(SHUTDOWN_GRACE, self.child.wait()).await.is_err() {
                let _ = self.child.start_kill();
                let _ = timeout(SHUTDOWN_GRACE, self.child.wait()).await;
            }
        }
    }
}

async fn request(
    client: &reqwest::Client,
    connection: &Connection,
    method: reqwest::Method,
    path: &str,
    body: Option<Vec<u8>>,
) -> Result<reqwest::Response, BridgeError> {
    let mut builder = client
        .request(
            method,
            format!("http://127.0.0.1:{}{}", connection.port, path),
        )
        .bearer_auth(&connection.token)
        .header(reqwest::header::ACCEPT, "application/json");
    if let Some(body) = body {
        builder = builder
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body);
    }
    builder
        .send()
        .await
        .map_err(|_| BridgeError::new("transport_error", "The worker request failed."))
}

async fn check_health(
    client: &reqwest::Client,
    connection: &Connection,
) -> Result<(), BridgeError> {
    let failed = || BridgeError::new("worker_health_failed", "The worker health check failed.");
    let response = request(
        client,
        connection,
        reqwest::Method::GET,
        "/management/v1/health",
        None,
    )
    .await
    .map_err(|_| failed())?;
    if !response.status().is_success() {
        return Err(failed());
    }
    let body = response.bytes().await.map_err(|_| failed())?;
    let value: Value = serde_json::from_slice(&body).map_err(|_| failed())?;
    if value.get("status").and_then(Value::as_str) == Some("ok")
        && value.get("protocolVersion").and_then(Value::as_u64) == Some(PROTOCOL_VERSION)
    {
        Ok(())
    } else {
        Err(failed())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelStatus {
    id: String,
    runtime_state: String,
}

#[derive(Deserialize)]
struct ModelCatalog {
    models: Vec<ModelStatus>,
}

#[derive(Deserialize)]
struct ErrorEnvelope {
    error: ErrorBody,
}

#[derive(Deserialize)]
struct ErrorBody {
    code: String,
    message: String,
}

async fn error_from_response(response: reqwest::Response) -> BridgeError {
    let status = response.status().as_u16();
    if let Ok(body) = response.bytes().await {
        if let Ok(envelope) = serde_json::from_slice::<ErrorEnvelope>(&body) {
            if !envelope.error.code.is_empty() && !envelope.error.message.is_empty() {
                return BridgeError::new(envelope.error.code, envelope.error.message);
            }
        }
    }
    BridgeError::new(
        format!("worker_http_{status}"),
        "The worker rejected the request.",
    )
}

/// Ensure the requested model is the one ready in the worker.
///
/// A cancelled load finishes and is observed before streaming. A short bounded
/// retry covers the worker briefly reporting `generating` or `unloading` after
/// a disconnect.
async fn ensure_model_loaded(
    inner: &InferenceInner,
    connection: &Connection,
    model: &str,
) -> Result<(), BridgeError> {
    let busy = || BridgeError::new("worker_busy", "The worker could not switch models.");
    for attempt in 0..SWITCH_RETRIES {
        if attempt != 0 {
            tokio::time::sleep(SWITCH_RETRY).await;
        }
        let response = request(
            &inner.client,
            connection,
            reqwest::Method::GET,
            "/management/v1/models",
            None,
        )
        .await?;
        if !response.status().is_success() {
            return Err(error_from_response(response).await);
        }
        let body = response.bytes().await.map_err(|_| {
            BridgeError::new(
                "invalid_response",
                "The local worker model catalog is invalid.",
            )
        })?;
        let catalog: ModelCatalog = serde_json::from_slice(&body).map_err(|_| {
            BridgeError::new(
                "invalid_response",
                "The local worker model catalog is invalid.",
            )
        })?;
        if !catalog.models.iter().any(|status| status.id == model) {
            return Err(BridgeError::new("unknown_model", "Unknown local model."));
        }
        let active = catalog.models.iter().find(|status| {
            matches!(
                status.runtime_state.as_str(),
                "ready" | "generating" | "loading" | "unloading"
            )
        });
        let Some(active) = active else {
            if load_model(inner, connection, model).await? {
                return Ok(());
            }
            continue;
        };
        if active.id == model {
            if active.runtime_state == "ready" {
                return Ok(());
            }
            continue;
        }
        if active.runtime_state != "ready" {
            continue;
        }
        validate_model_id(&active.id)?;
        let response = request(
            &inner.client,
            connection,
            reqwest::Method::POST,
            &format!("/management/v1/models/{}/unload", active.id),
            Some(Vec::new()),
        )
        .await?;
        if !response.status().is_success() {
            if response.status().as_u16() == 409 {
                continue;
            }
            return Err(error_from_response(response).await);
        }
        if load_model(inner, connection, model).await? {
            return Ok(());
        }
    }
    Err(busy())
}

/// Returns `Ok(false)` when the worker reports a transient busy state.
async fn load_model(
    inner: &InferenceInner,
    connection: &Connection,
    model: &str,
) -> Result<bool, BridgeError> {
    let response = request(
        &inner.client,
        connection,
        reqwest::Method::POST,
        &format!("/management/v1/models/{model}/load"),
        Some(Vec::new()),
    )
    .await?;
    if response.status().is_success() {
        return Ok(true);
    }
    let status = response.status().as_u16();
    let error = error_from_response(response).await;
    if status == 409 {
        if matches!(error.code.as_str(), "model_not_installed" | "unknown_model") {
            return Err(error);
        }
        return Ok(false);
    }
    Err(error)
}

fn validate_chat_body(body: &Value) -> Result<(String, Vec<u8>), BridgeError> {
    let object = body
        .as_object()
        .ok_or_else(|| BridgeError::invalid_request("The chat body must be an object."))?;
    if object.get("stream") != Some(&Value::Bool(true)) {
        return Err(BridgeError::invalid_request("The chat body must stream."));
    }
    let model = object
        .get("model")
        .and_then(Value::as_str)
        .ok_or_else(|| BridgeError::invalid_request("The chat body needs a model."))?;
    validate_model_id(model)?;
    let bytes = serde_json::to_vec(body)
        .map_err(|_| BridgeError::invalid_request("The chat body is invalid."))?;
    Ok((model.to_owned(), bytes))
}

async fn chat_stream(
    inner: &Arc<InferenceInner>,
    paths: &Paths,
    model: &str,
    body: Vec<u8>,
    events: &Channel<Value>,
    operation: &Operation,
) -> Result<(), BridgeError> {
    let _chat = tokio::select! {
        _ = operation.wait_cancelled() => return Err(BridgeError::aborted()),
        guard = inner.chat.lock() => guard,
    };
    let mut reset_used = false;
    let connection = loop {
        let connection = tokio::select! {
            _ = operation.wait_cancelled() => return Err(BridgeError::aborted()),
            connection = inner.worker_connection(paths) => connection?,
        };
        let ensure = ensure_model_loaded(inner, &connection, model).await;
        if operation.is_cancelled() {
            return Err(BridgeError::aborted());
        }
        match ensure {
            Ok(()) => break connection,
            Err(error)
                if !reset_used
                    && matches!(
                        error.code.as_str(),
                        "worker_busy" | "transport_error" | "invalid_response" | "unknown_model"
                    ) =>
            {
                inner.reset_worker().await;
                reset_used = true;
            }
            Err(error) => return Err(error),
        }
    };

    let request = inner
        .client
        .post(format!(
            "http://127.0.0.1:{}/v1/chat/completions",
            connection.port
        ))
        .bearer_auth(&connection.token)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body)
        .send();
    let mut response = tokio::select! {
        _ = operation.wait_cancelled() => return Err(BridgeError::aborted()),
        response = request => response.map_err(|_| BridgeError::new(
            "transport_error",
            "The chat request failed.",
        ))?,
    };
    send_event(
        events,
        json!({ "type": "response", "status": response.status().as_u16() }),
    )?;
    loop {
        let next = tokio::select! {
            _ = operation.wait_cancelled() => return Err(BridgeError::aborted()),
            next = response.chunk() => next,
        };
        match next {
            Ok(Some(bytes)) => {
                for chunk in bytes.chunks(MAX_CHAT_CHUNK_BYTES) {
                    send_event(events, json!({ "type": "chunk", "bytes": chunk }))?;
                }
            }
            Ok(None) => break,
            Err(_) => {
                inner.reset_worker().await;
                return Err(BridgeError::new(
                    "transport_error",
                    "The chat stream failed.",
                ));
            }
        }
    }
    send_event(events, json!({ "type": "end" }))
}

#[tauri::command]
pub fn local_inference_available(app: AppHandle) -> bool {
    checked_paths(&app).is_ok()
}

#[tauri::command]
pub async fn local_inference_models(
    window: WebviewWindow,
    state: State<'_, LocalInference>,
    request_id: String,
    request: Value,
    events: Channel<Value>,
) -> Result<Value, BridgeError> {
    validate_request_id(&request_id)?;
    let paths = checked_paths(window.app_handle())?;
    ensure_store(&paths).await?;
    let native = native_model_request(&request, &paths.store)?;

    let inner = Arc::clone(&state.inner);
    let operation = Arc::new(Operation::default());
    let registration = inner.register(window.label(), &request_id, Arc::clone(&operation))?;
    if operation.is_cancelled() {
        return Err(BridgeError::aborted());
    }

    let (child, stdin, stdout, stderr) = spawn_model_command(&paths)?;

    send_event(&events, json!({ "type": "started" }))?;
    let result = model_task(
        &native,
        Some(&events),
        &operation,
        child,
        stdin,
        stdout,
        stderr,
    )
    .await;
    drop(registration);
    result
}

/// Spawn the one-shot model command with piped stdio.
fn spawn_model_command(
    paths: &Paths,
) -> Result<
    (
        Child,
        ChildStdin,
        tokio::process::ChildStdout,
        tokio::process::ChildStderr,
    ),
    BridgeError,
> {
    let failed = || BridgeError::new("command_spawn_failed", "The model command could not start.");
    let mut child = Command::new(&paths.models)
        .current_dir(&paths.inference)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| failed())?;
    let stdin = child.stdin.take().ok_or_else(|| {
        BridgeError::new(
            "command_spawn_failed",
            "The model command input is unavailable.",
        )
    })?;
    let stdout = child.stdout.take().ok_or_else(|| {
        BridgeError::new(
            "command_spawn_failed",
            "The model command output is unavailable.",
        )
    })?;
    let stderr = child.stderr.take().ok_or_else(|| {
        BridgeError::new(
            "command_spawn_failed",
            "The model command diagnostics are unavailable.",
        )
    })?;
    Ok((child, stdin, stdout, stderr))
}

/// Build the one-shot request that removes one installed model.
fn remove_request(store: &Path, model: &str) -> Result<NativeModelRequest, BridgeError> {
    validate_model_id(model)?;
    Ok(NativeModelRequest {
        command: "remove".to_owned(),
        store_root: store
            .to_str()
            .ok_or_else(|| {
                BridgeError::new("store_unavailable", "The model store path is invalid.")
            })?
            .to_owned(),
        query: None,
        recommendation: None,
        quantization: None,
        max_download_bytes: None,
        repository: None,
        revision: None,
        model_id: Some(model.to_owned()),
    })
}

/// A removal result carries the boolean `removed` flag.
fn remove_result(value: &Value) -> Result<(), BridgeError> {
    if value.get("removed").and_then(Value::as_bool).is_some() {
        Ok(())
    } else {
        Err(BridgeError::new(
            "invalid_response",
            "Invalid removal result.",
        ))
    }
}

/// Unload the model when the worker holds it, then delete its files.
///
/// The caller holds the chat lock, so no generation can stream during the
/// removal. A busy worker reports busy instead of deleting files in use.
async fn remove_via_worker(
    inner: &InferenceInner,
    connection: &Connection,
    paths: &Paths,
    model: &str,
) -> Result<Value, BridgeError> {
    let invalid = || {
        BridgeError::new(
            "invalid_response",
            "The local worker removal response is invalid.",
        )
    };
    let catalog_response = request(
        &inner.client,
        connection,
        reqwest::Method::GET,
        "/management/v1/models",
        None,
    )
    .await?;
    if !catalog_response.status().is_success() {
        return Err(error_from_response(catalog_response).await);
    }
    let catalog: ModelCatalog =
        serde_json::from_slice(&catalog_response.bytes().await.map_err(|_| invalid())?)
            .map_err(|_| invalid())?;
    let held = catalog.models.iter().any(|status| {
        status.id == model
            && matches!(
                status.runtime_state.as_str(),
                "ready" | "loading" | "generating" | "unloading"
            )
    });
    if held {
        let unload = request(
            &inner.client,
            connection,
            reqwest::Method::POST,
            &format!("/management/v1/models/{}/unload", model),
            Some(Vec::new()),
        )
        .await?;
        if unload.status().as_u16() == 409 {
            return Err(BridgeError::busy());
        }
        if !unload.status().is_success() {
            return Err(error_from_response(unload).await);
        }
    }
    let removal = request(
        &inner.client,
        connection,
        reqwest::Method::DELETE,
        &format!("/management/v1/models/{}/files", model),
        None,
    )
    .await?;
    match removal.status().as_u16() {
        // The worker can miss models installed after startup. Check the store.
        404 => return remove_via_command(paths, model).await,
        409 => return Err(BridgeError::busy()),
        _ => {}
    }
    if !removal.status().is_success() {
        return Err(error_from_response(removal).await);
    }
    let value: Value = serde_json::from_slice(&removal.bytes().await.map_err(|_| invalid())?)
        .map_err(|_| invalid())?;
    remove_result(&value)?;
    Ok(value)
}

/// Remove the files with the one-shot model command under a store lease.
async fn remove_via_command(paths: &Paths, model: &str) -> Result<Value, BridgeError> {
    let native = remove_request(&paths.store, model)?;
    let (child, stdin, stdout, stderr) = spawn_model_command(paths)?;
    let operation = Arc::new(Operation::default());
    let value = model_task(&native, None, &operation, child, stdin, stdout, stderr).await?;
    remove_result(&value)?;
    Ok(value)
}

/// Remove one installed model.
///
/// The chat lock serializes the removal with generations and model switches.
/// An active chat reports busy instead of deleting files that are in use.
/// A running worker unloads the model first; otherwise the one-shot model
/// command removes the files under its exclusive store lease.
#[tauri::command]
pub async fn local_inference_remove(
    window: WebviewWindow,
    state: State<'_, LocalInference>,
    model_id: String,
) -> Result<Value, BridgeError> {
    validate_model_id(&model_id)?;
    let paths = checked_paths(window.app_handle())?;
    ensure_store(&paths).await?;
    remove_installed_model(&state.inner, &paths, &model_id).await
}

async fn remove_installed_model(
    inner: &InferenceInner,
    paths: &Paths,
    model: &str,
) -> Result<Value, BridgeError> {
    let Ok(_chat) = inner.chat.try_lock() else {
        return Err(BridgeError::busy());
    };
    if let Some(connection) = inner.worker_connection_if_alive().await {
        remove_via_worker(inner, &connection, paths, model).await
    } else {
        remove_via_command(paths, model).await
    }
}

async fn model_task(
    request: &NativeModelRequest,
    events: Option<&Channel<Value>>,
    operation: &Operation,
    mut child: Child,
    mut stdin: ChildStdin,
    stdout: tokio::process::ChildStdout,
    stderr: tokio::process::ChildStderr,
) -> Result<Value, BridgeError> {
    tauri::async_runtime::spawn(drain(stderr));
    let mut line = serde_json::to_vec(request)
        .map_err(|_| BridgeError::invalid_request("Invalid local model request."))?;
    if line.len() + 1 > MAX_MODEL_REQUEST_BYTES {
        return Err(BridgeError::invalid_request(
            "The model request exceeds 64 KiB.",
        ));
    }
    line.push(b'\n');
    let write = async {
        stdin.write_all(&line).await?;
        stdin.flush().await
    };
    let wrote = tokio::select! {
        _ = operation.wait_cancelled() => None,
        result = write => Some(result),
    };
    drop(stdin);
    if !matches!(wrote, Some(Ok(()))) {
        terminate_child(&mut child);
        let _ = wait_or_kill(&mut child).await;
        return Err(if operation.is_cancelled() {
            BridgeError::aborted()
        } else {
            BridgeError::new("command_spawn_failed", "The model command input failed.")
        });
    }

    let mut reader = BufReader::new(stdout);
    let (sender, mut lines) = mpsc::channel(16);
    tauri::async_runtime::spawn(async move {
        loop {
            let item = match read_limited_line(&mut reader, MAX_MODEL_FRAME_BYTES).await {
                Ok(Some(line)) => Ok(line),
                Ok(None) => break,
                Err(()) => Err(()),
            };
            let failed = item.is_err();
            if sender.send(item).await.is_err() || failed {
                break;
            }
        }
    });

    let mut terminal = None;
    let mut invalid = None;
    let mut stopping = false;
    loop {
        if stopping {
            drain_lines(&mut lines).await;
            break;
        }
        tokio::select! {
            biased;
            _ = operation.wait_cancelled() => {
                terminate_child(&mut child);
                stopping = true;
            }
            item = lines.recv() => match item {
                Some(Ok(line)) => {
                    if terminal.is_some() {
                        invalid = Some(invalid_frame());
                        break;
                    }
                    let frame: NativeFrame = match serde_json::from_slice(&line) {
                        Ok(frame) => frame,
                        Err(_) => {
                            invalid = Some(invalid_frame());
                            break;
                        }
                    };
                    match frame {
                        NativeFrame::Progress { value } => {
                            if let Some(events) = events {
                                if let Err(error) =
                                    send_event(events, json!({ "type": "progress", "value": value }))
                                {
                                    invalid = Some(error);
                                    break;
                                }
                            }
                        }
                        NativeFrame::Result { value } => {
                            terminal = Some(NativeFrame::Result { value });
                        }
                        NativeFrame::Error { code, message } => {
                            terminal = Some(NativeFrame::Error { code, message });
                        }
                    }
                }
                Some(Err(())) => {
                    invalid = Some(invalid_frame());
                    break;
                }
                None => break,
            },
        }
    }
    if let Some(error) = invalid {
        terminate_child(&mut child);
        drain_lines(&mut lines).await;
        let _ = wait_or_kill(&mut child).await;
        return Err(if operation.is_cancelled() {
            BridgeError::aborted()
        } else {
            error
        });
    }
    if stopping {
        let _ = wait_or_kill(&mut child).await;
        return Err(BridgeError::aborted());
    }
    if operation.is_cancelled() {
        terminate_child(&mut child);
    }
    let status = wait_or_kill(&mut child).await;
    if operation.is_cancelled() {
        return Err(BridgeError::aborted());
    }
    match terminal {
        Some(NativeFrame::Error { code, .. }) if code == "cancelled" => Err(BridgeError::aborted()),
        Some(NativeFrame::Error { code, message }) => Err(BridgeError::new(code, message)),
        Some(NativeFrame::Result { value }) => {
            if !status.is_some_and(|status| status.success()) {
                return Err(BridgeError::new(
                    "command_failed",
                    "The model command failed.",
                ));
            }
            if request.command == "install" {
                install_result(&value)?;
            }
            Ok(value)
        }
        Some(NativeFrame::Progress { .. }) => unreachable!("progress is not terminal"),
        None => Err(invalid_frame()),
    }
}

fn invalid_frame() -> BridgeError {
    BridgeError::new("invalid_response", "Invalid local model frame.")
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum NativeFrame {
    Progress { value: Value },
    Result { value: Value },
    Error { code: String, message: String },
}

fn install_result(value: &Value) -> Result<(), BridgeError> {
    let invalid = || BridgeError::new("invalid_response", "Invalid install result.");
    let state = value
        .as_object()
        .and_then(|object| object.get("state"))
        .and_then(Value::as_str)
        .ok_or_else(invalid)?;
    match state {
        "complete" => Ok(()),
        "cancelled" => Err(BridgeError::aborted()),
        "failed" => {
            if let (Some(code), Some(message)) = (
                value
                    .get("error")
                    .and_then(|error| error.get("code"))
                    .and_then(Value::as_str)
                    .filter(|code| !code.is_empty()),
                value
                    .get("error")
                    .and_then(|error| error.get("message"))
                    .and_then(Value::as_str),
            ) {
                return Err(BridgeError::new(code, message));
            }
            Err(BridgeError::new("command_failed", "The install failed."))
        }
        _ => Err(invalid()),
    }
}

#[tauri::command]
pub async fn local_inference_cancel(
    window: WebviewWindow,
    state: State<'_, LocalInference>,
    request_id: String,
) -> Result<(), BridgeError> {
    validate_request_id(&request_id)?;
    if let Some(operation) = state.inner.operation(window.label(), &request_id) {
        cancel_operation(&operation).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn local_inference_chat(
    window: WebviewWindow,
    state: State<'_, LocalInference>,
    request_id: String,
    body: Value,
    events: Channel<Value>,
) -> Result<(), BridgeError> {
    validate_request_id(&request_id)?;
    let paths = checked_paths(window.app_handle())?;
    ensure_store(&paths).await?;
    let (model, body) = validate_chat_body(&body)?;

    let inner = Arc::clone(&state.inner);
    let operation = Arc::new(Operation {
        chat: true,
        ..Operation::default()
    });
    let registration = inner.register(window.label(), &request_id, Arc::clone(&operation))?;
    send_event(&events, json!({ "type": "started" }))?;
    let result = chat_stream(&inner, &paths, &model, body, &events, &operation).await;
    drop(registration);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> PathBuf {
        PathBuf::from("/tmp/abrys-models")
    }

    #[test]
    fn serializes_only_fields_for_each_model_command() {
        let list = serde_json::to_value(
            native_model_request(&json!({ "command": "list" }), &store()).unwrap(),
        )
        .unwrap();
        assert_eq!(
            list,
            json!({ "command": "list", "storeRoot": "/tmp/abrys-models" })
        );

        let search = serde_json::to_value(
            native_model_request(
                &json!({
                    "command": "search",
                    "query": "Qwen3",
                    "recommendation": "custom",
                    "quantization": "4-bit",
                    "maxDownloadBytes": 400000000
                }),
                &store(),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(search["query"], "Qwen3");
        assert_eq!(search["recommendation"], "custom");
        assert_eq!(search["quantization"], "4-bit");
        assert_eq!(search["maxDownloadBytes"], 400000000);
        assert!(search.get("repository").is_none());

        let install = serde_json::to_value(
            native_model_request(
                &json!({
                    "command": "install",
                    "repository": "mlx-community/Qwen3-0.6B-4bit",
                    "revision": "main"
                }),
                &store(),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(install["storeRoot"], "/tmp/abrys-models");
        assert_eq!(install["repository"], "mlx-community/Qwen3-0.6B-4bit");
        assert!(install.get("query").is_none());
    }

    #[test]
    fn rejects_unknown_and_mismatched_model_fields() {
        for request in [
            json!({ "command": "list", "query": "x" }),
            json!({ "command": "search", "repository": "a/b" }),
            json!({ "command": "install", "repository": "a/b", "query": "x" }),
            json!({ "command": "catalog" }),
            json!({ "command": "remove", "modelId": "x" }),
            json!({ "command": "remove", "repository": "a/b" }),
            json!({ "command": "list", "storeRoot": "/tmp/other" }),
        ] {
            assert!(
                native_model_request(&request, &store()).is_err(),
                "{request}"
            );
        }
    }

    #[test]
    fn remove_requests_carry_only_the_model_id_and_store() {
        let remove =
            serde_json::to_value(remove_request(&store(), "qwen3-4b-4bit").unwrap()).unwrap();
        assert_eq!(
            remove,
            json!({ "command": "remove", "storeRoot": "/tmp/abrys-models", "modelId": "qwen3-4b-4bit" })
        );
        assert!(remove_request(&store(), "../escape").is_err());
        assert!(remove_request(&store(), "owner/model").is_err());
    }

    #[test]
    fn removal_results_require_a_boolean_flag() {
        assert!(remove_result(&json!({ "removed": true })).is_ok());
        assert!(remove_result(&json!({ "removed": false })).is_ok());
        assert!(remove_result(&json!({})).is_err());
        assert!(remove_result(&json!({ "removed": "yes" })).is_err());
    }

    #[test]
    fn validates_request_and_model_ids() {
        assert!(validate_request_id("1b4e28ba-2fa1-11d2-883f-0016d3cca427").is_ok());
        assert!(validate_request_id("").is_err());
        assert!(validate_request_id("../escape").is_err());
        assert!(validate_request_id("line\nbreak").is_err());

        assert!(validate_model_id("qwen3-4b-4bit").is_ok());
        assert!(validate_model_id("Qwen3_0_6B").is_ok());
        assert!(validate_model_id("../model").is_err());
        assert!(validate_model_id("owner/model").is_err());
        assert!(validate_model_id("model.name").is_err());
    }

    #[test]
    fn reads_repeated_lines_with_a_bound() {
        tauri::async_runtime::block_on(async {
            let mut reader = BufReader::new(&b"one\ntwo\n"[..]);
            assert_eq!(
                read_limited_line(&mut reader, 3).await.unwrap(),
                Some(b"one".to_vec())
            );
            assert_eq!(
                read_limited_line(&mut reader, 3).await.unwrap(),
                Some(b"two".to_vec())
            );
            assert_eq!(read_limited_line(&mut reader, 3).await.unwrap(), None);

            let mut exact = BufReader::new(&b"abc\n"[..]);
            assert_eq!(
                read_limited_line(&mut exact, 3).await.unwrap(),
                Some(b"abc".to_vec())
            );
            let mut oversize = BufReader::new(&b"four\n"[..]);
            assert!(read_limited_line(&mut oversize, 3).await.is_err());
            let mut partial = BufReader::new(&b"no newline"[..]);
            assert!(read_limited_line(&mut partial, 32).await.is_err());
        });
    }

    #[test]
    fn validates_ready_frame() {
        assert_eq!(
            parse_ready_frame(br#"{"type":"ready","protocolVersion":1,"port":54321}"#).unwrap(),
            54321
        );
        for frame in [
            br#"{"type":"ready","protocolVersion":2,"port":54321}"#.as_slice(),
            br#"{"type":"ready","protocolVersion":1,"port":0}"#.as_slice(),
            br#"{"type":"ready","protocolVersion":1,"port":70000}"#.as_slice(),
            br#"{"type":"ready","protocolVersion":1,"port":54321,"token":"x"}"#.as_slice(),
            br#"{"type":"ready","protocolVersion":1}"#.as_slice(),
        ] {
            assert!(
                parse_ready_frame(frame).is_err(),
                "{}",
                String::from_utf8_lossy(frame)
            );
        }
    }

    #[test]
    fn chat_requires_a_streaming_object() {
        assert!(validate_chat_body(
            &json!({ "model": "qwen3-4b-4bit", "messages": [], "stream": true })
        )
        .is_ok());
        assert!(validate_chat_body(&json!({ "model": "qwen3-4b-4bit", "messages": [] })).is_err());
        assert!(validate_chat_body(&json!({ "model": "qwen3-4b-4bit", "stream": false })).is_err());
        assert!(validate_chat_body(&json!({ "model": "../model", "stream": true })).is_err());
        assert!(validate_chat_body(&json!([])).is_err());
    }

    #[test]
    fn parses_native_ndjson_frames() {
        let progress: NativeFrame = serde_json::from_value(
            json!({ "type": "progress", "value": { "state": "downloading" } }),
        )
        .unwrap();
        assert!(matches!(progress, NativeFrame::Progress { .. }));
        let result: NativeFrame =
            serde_json::from_value(json!({ "type": "result", "value": { "models": [] } })).unwrap();
        assert!(matches!(result, NativeFrame::Result { .. }));
        let error: NativeFrame =
            serde_json::from_value(json!({ "type": "error", "code": "busy", "message": "Busy." }))
                .unwrap();
        assert!(matches!(error, NativeFrame::Error { .. }));
        assert!(serde_json::from_value::<NativeFrame>(json!({ "type": "unknown" })).is_err());
    }

    #[test]
    fn install_results_require_terminal_states() {
        assert!(install_result(&json!({ "state": "complete" })).is_ok());
        assert_eq!(
            install_result(&json!({ "state": "cancelled" }))
                .unwrap_err()
                .code,
            "aborted"
        );
        assert_eq!(
            install_result(&json!({
                "state": "failed",
                "error": { "code": "hub_unavailable", "message": "Hub offline." }
            }))
            .unwrap_err()
            .code,
            "hub_unavailable"
        );
        assert_eq!(
            install_result(&json!({ "state": "downloading" }))
                .unwrap_err()
                .code,
            "invalid_response"
        );
    }

    #[test]
    fn bridge_errors_serialize_with_code_and_message() {
        let value = serde_json::to_value(BridgeError::aborted()).unwrap();
        assert_eq!(value["code"], "aborted");
        assert!(value["message"]
            .as_str()
            .is_some_and(|message| !message.is_empty()));
        assert!(value.get("token").is_none());
        let busy = serde_json::to_value(BridgeError::busy()).unwrap();
        assert_eq!(busy["code"], "busy");
        assert!(busy["message"]
            .as_str()
            .is_some_and(|message| !message.is_empty()));
    }

    #[test]
    fn private_store_is_absolute_and_created() {
        let path = std::env::temp_dir().join(format!("abrys-store-{}", uuid::Uuid::new_v4()));
        prepare_store(&path).unwrap();
        assert!(path.is_dir());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
        std::fs::remove_dir_all(path).unwrap();
        assert!(prepare_store(Path::new("relative")).is_err());
    }

    #[test]
    #[cfg(target_os = "macos")]
    #[ignore = "requires staged inference resources and an installed dynamic model fixture"]
    fn real_worker_removes_models_with_stale_and_loaded_inventory() {
        let inference = PathBuf::from(std::env::var("ABRYS_INFERENCE_DIR").unwrap());
        let fixture = PathBuf::from(std::env::var("ABRYS_MODEL_STORE").unwrap());
        let model = std::env::var("ABRYS_TEST_MODELS").unwrap();
        validate_model_id(&model).unwrap();
        let store = std::env::temp_dir().join(format!("abrys-removal-{}", uuid::Uuid::new_v4()));
        prepare_store(&store).unwrap();
        let paths = Paths {
            models: inference.join("abrys-models"),
            worker: inference.join("abrys-worker"),
            bundle: inference.join("mlx-swift_Cmlx.bundle"),
            inference,
            store,
        };
        let fixture_model = fixture.join("models").join(&model);
        let revision = std::fs::read_dir(&fixture_model)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .file_name();
        let installed = paths.store.join("models").join(&model).join(revision);
        let metadata = format!("{model}.json");
        let copy_fixture = || {
            for (source, destination) in [
                (fixture_model.clone(), paths.store.join("models")),
                (
                    fixture.join("metadata").join(&metadata),
                    paths.store.join("metadata"),
                ),
            ] {
                std::fs::create_dir_all(&destination).unwrap();
                assert!(std::process::Command::new("cp")
                    .arg("-cR")
                    .arg(source)
                    .arg(destination)
                    .status()
                    .unwrap()
                    .success());
            }
            assert!(installed.is_dir());
        };
        tauri::async_runtime::block_on(async {
            let inference = LocalInference::new();
            inference.inner.worker_connection(&paths).await.unwrap();

            // The worker started before the model was installed.
            copy_fixture();
            assert_eq!(
                remove_installed_model(&inference.inner, &paths, &model)
                    .await
                    .unwrap(),
                json!({"removed": true})
            );
            assert!(!installed.exists());

            // The first chat refreshes the worker's inventory and loads the model.
            copy_fixture();
            let (_, body) = validate_chat_body(&json!({
                "model": model, "messages": [{"role":"user","content":"Say hello."}],
                "max_tokens": 16, "stream": true
            }))
            .unwrap();
            chat_stream(
                &inference.inner,
                &paths,
                &model,
                body,
                &Channel::new(|message| {
                    let frame: Value = message.deserialize()?;
                    if frame["type"] == "response" {
                        assert_eq!(frame["status"], 200);
                    }
                    Ok(())
                }),
                &Operation::default(),
            )
            .await
            .unwrap();

            let chat = inference.inner.chat.lock().await;
            assert_eq!(
                remove_installed_model(&inference.inner, &paths, &model)
                    .await
                    .unwrap_err()
                    .code,
                "busy"
            );
            assert!(installed.is_dir());
            drop(chat);

            assert_eq!(
                remove_installed_model(&inference.inner, &paths, &model)
                    .await
                    .unwrap(),
                json!({"removed": true})
            );
            assert!(!installed.exists());
            assert_eq!(
                remove_installed_model(&inference.inner, &paths, &model)
                    .await
                    .unwrap(),
                json!({"removed": false})
            );
            inference.shutdown().await;
        });
        std::fs::remove_dir_all(paths.store).unwrap();
    }

    #[test]
    #[ignore = "requires staged inference resources"]
    fn real_worker_bundle() {
        let inference = PathBuf::from(std::env::var("ABRYS_INFERENCE_DIR").unwrap());
        let store = PathBuf::from(std::env::var("ABRYS_MODEL_STORE").unwrap());
        prepare_store(&store).unwrap();
        let paths = Paths {
            models: inference.join("abrys-models"),
            worker: inference.join("abrys-worker"),
            bundle: inference.join("mlx-swift_Cmlx.bundle"),
            inference,
            store,
        };
        tauri::async_runtime::block_on(async {
            let inference = LocalInference::new();
            inference.inner.worker_connection(&paths).await.unwrap();
            if let Ok(models) = std::env::var("ABRYS_TEST_MODELS") {
                for (index, model) in models.split(',').enumerate() {
                    let operation = Arc::new(Operation::default());
                    let frames = Arc::new(StdMutex::new(Vec::<Value>::new()));
                    let cancel = index == 1;
                    let events = Channel::new({
                        let frames = Arc::clone(&frames);
                        let operation = Arc::clone(&operation);
                        move |message| {
                            let frame: Value = message.deserialize()?;
                            if cancel && frame["type"] == "chunk" {
                                operation.request_cancel();
                            }
                            frames.lock().unwrap().push(frame);
                            Ok(())
                        }
                    });
                    let (_, body) = validate_chat_body(&json!({
                        "model": model,
                        "messages": [{"role":"user","content":"Write a long explanation of why the sky appears blue."}],
                        "max_tokens": 96,
                        "stream": true
                    }))
                    .unwrap();
                    let result =
                        chat_stream(&inference.inner, &paths, model, body, &events, &operation)
                            .await;
                    if cancel {
                        assert_eq!(result.unwrap_err().code, "aborted");
                        continue;
                    }
                    result.unwrap();
                    let frames = frames.lock().unwrap();
                    assert_eq!(frames[0], json!({"type":"response","status":200}));
                    assert_eq!(frames.last().unwrap()["type"], "end");
                    let bytes: Vec<u8> = frames
                        .iter()
                        .filter_map(|frame| frame["bytes"].as_array())
                        .flatten()
                        .map(|byte| byte.as_u64().unwrap() as u8)
                        .collect();
                    let text = String::from_utf8(bytes).unwrap();
                    assert!(text.contains("\"content\":"));
                    assert!(text.contains("[DONE]"));
                }
            }
            inference.shutdown().await;
        });
    }
}
