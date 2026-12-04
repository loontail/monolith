//! Monolith desktop shell: commands, channels, windows. All state and IO live
//! in the workspace crates; this crate wires them to Tauri.
//!
//! Startup order matters: the WebView2 environment is settled while the process has one
//! thread; the single-instance lock is taken before any folder is swept or any stored
//! state is touched (a second instance only focuses the first and exits); folders exist
//! before logging starts, and logging starts before anything else can fail, so every
//! later problem lands in the (redacted) log.

mod accounts;
#[cfg(target_os = "macos")]
mod app_menu;
mod attachments;
mod autostart;
mod browser;
mod chats_search;
mod context;
mod extensions;
mod external;
mod fsproto;
mod git;
mod git_profiles;
mod instance;
mod ipc;
mod library;
mod limits;
mod link;
mod links;
mod logging;
mod look;
mod lsp_manager;
mod mcp_library;
mod navigation;
mod notifications;
mod office;
mod ops;
mod paths;
mod permission_rules;
mod platform;
mod policy;
mod profiles;
mod programs;
mod project_meta;
mod project_settings;
mod projects;
mod quit;
mod registry;
mod runtime;
mod sessions;
mod settings;
mod settings_files;
mod shells;
#[cfg(test)]
mod source_scan;
mod store;
mod terminals;
mod termio;
mod tools;
mod tray;
mod trust;
mod updates;
mod viewproto;
mod webview_env;
mod window;
mod window_state;
mod workspace;
mod worktree_setup;
mod worktrees;

use std::sync::Arc;

use anyhow::Context;
use monolith_core::ToolEnv as _;

use crate::ipc::{AppState, AppWarning, WarningCode};
use crate::store::{StoreHandle, StoreMode};

/// The app's version: tauri.conf.json's, or the one a release build was given (build.rs). The
/// updater compares the same one (Tauri's package info); `version_is_the_one_tauri_has`.
pub(crate) const VERSION: &str = env!("MONOLITH_VERSION");

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // SAFETY: first statement of the process (main calls run directly); no other thread
    // exists yet.
    let cdp = unsafe { webview_env::prepare() };
    let code = match start(&cdp) {
        Ok(code) => code,
        Err(e) => {
            tracing::error!("startup failed: {e:#}");
            eprintln!("monolith: {e:#}");
            1
        }
    };
    // `start` has returned, so the log writer has flushed and joined.
    std::process::exit(code);
}

fn start(cdp: &webview_env::Cdp) -> anyhow::Result<i32> {
    let paths = paths::resolve()?;
    // One instance per data root, before any sweep (instance.rs).
    let instance = match instance::acquire(&paths.root).context("cannot take the single-instance lock")? {
        instance::Acquired::First(lock) => lock,
        instance::Acquired::Running(first) => {
            match instance::second_start(&paths.root, first, window::MAIN_TITLE)
                .context("cannot take the single-instance lock")?
            {
                instance::SecondStart::TookOver(lock) => lock,
                instance::SecondStart::Left(what) => {
                    eprintln!("monolith: already running for {}; {what}", paths.root.display());
                    return Ok(0);
                }
            }
        }
    };
    let instance = Arc::new(instance);
    // Before anything else takes time: a second start while this one loads is heard (instance.rs).
    let show_event = instance::ShowEvent::create(&paths.root);
    paths::create_all(&paths)?;
    let (log_guard, log_problem) = logging::init(&paths.logs());
    let mut warnings = Vec::new();
    if let Some(problem) = log_problem {
        warnings.push(AppWarning { code: WarningCode::LoggingDegraded, detail: Some(problem) });
    }

    tracing::info!(
        version = VERSION,
        debug = cfg!(debug_assertions),
        root = %paths.root.display(),
        "Monolith starting"
    );
    tracing::debug!(lock = %instance.path.display(), "single-instance lock held");
    match cdp {
        webview_env::Cdp::On(port) => {
            tracing::warn!("MONOLITH_DEV_CDP=1: the main webview accepts CDP on 127.0.0.1:{port} (debug build)");
        }
        webview_env::Cdp::BadPort(value) => {
            tracing::warn!("MONOLITH_DEV_CDP_PORT={value:?} is not a port from 1024 to 65535; CDP stays off");
        }
        webview_env::Cdp::Off => {}
    }

    let unprotected = paths::protect(&paths);
    if !unprotected.is_empty() {
        let names: Vec<String> = unprotected.iter().map(|p| p.display().to_string()).collect();
        warnings.push(AppWarning { code: WarningCode::FoldersNotProtected, detail: Some(names.join("; ")) });
    }
    match paths::sweep_runtime(&paths.runtime()) {
        Ok(report) if report.removed > 0 || report.failed > 0 => {
            tracing::info!(removed = report.removed, failed = report.failed, "swept stale runtime folders");
        }
        Ok(_) => {}
        Err(e) => tracing::warn!(error = %e, "cannot sweep the runtime folder"),
    }

    let store = StoreHandle::open(&paths);
    match store.mode() {
        StoreMode::Sqlite => {}
        StoreMode::Memory => warnings.push(AppWarning { code: WarningCode::SettingsNotSaved, detail: None }),
        StoreMode::MemoryAfterError => warnings.push(AppWarning { code: WarningCode::StorageFailed, detail: None }),
    }

    // macOS: the user's environment is their login shell's, read once per run (it may take some
    // seconds); read it now on a thread of its own, so no command waits for it later.
    #[cfg(target_os = "macos")]
    if let Err(e) = std::thread::Builder::new().name("login-env".into()).spawn(|| {
        if let Err(e) = monolith_adapter_claude::env::user_default_environment() {
            tracing::warn!(error = %e, "the user's environment could not be read");
        }
    }) {
        tracing::warn!(error = %e, "cannot read the user's environment ahead");
    }

    let specta = ipc::specta_builder();
    #[cfg(debug_assertions)]
    export_dev_bindings(&specta);

    let webview_dir = paths::ui_webview_dir(&paths);
    // The workspace service: its deny rules know the stored profiles.
    let workspace = workspace::create(&paths, &store.list_profiles().unwrap_or_default());
    let store = Arc::new(store);
    // The session runtime: startup pass over the store, then the bridge (runtime.rs).
    let runtime = runtime::Runtime::start(&paths, Arc::clone(&store), cdp.is_on());
    // The language-server manager: local only here; once the window is up, the servers it
    // installed follow the catalog by themselves (lsp.autoUpdate, on unless turned off).
    let lsp = Arc::new(lsp_manager::LspState::open(&paths));
    // The browser pane: nothing runs before the user opens a tab; only the folders a
    // crash left are emptied, on a thread of their own.
    let browser = Arc::new(browser::BrowserState::new(&paths, Arc::clone(&store)));
    browser.startup();
    let drafts_dir = paths.drafts();
    let state = AppState { paths, store, warnings, made: Arc::default() };
    // The user's own shells for the terminal panel (shells/): no chat, profile or sign-in
    // state; started only when the user opens the panel.
    let shells = Arc::new(shells::ShellHost::new(shells::ShellHostConfig {
        bundled_conpty: bundled_conpty(),
        base_env: Box::new(|| monolith_adapter_claude::env::user_default_environment().map_err(|e| e.to_string())),
        tool_env: {
            let identities = Arc::clone(&runtime.git_identities);
            Box::new(move |cwd| identities.for_folder(cwd).set)
        },
        cdp_blocked: runtime.check_cdp().is_err(),
    }));
    let exit_shells = Arc::clone(&shells);

    // Office files as PDF through the user's LibreOffice: started only by a click.
    let office = Arc::new(office::Office::new());
    office.sweep();
    let exit_office = Arc::clone(&office);

    // Git (git/): the repositories registered this run, as the workspace guard allows.
    let git_view = Arc::new(git::GitView::new(Arc::clone(&workspace)));
    let profiles = (Arc::clone(&runtime), Arc::clone(&git_view));

    // The viewer frames' handler: installed on the main webview in window.rs.
    let viewers = Arc::new(viewproto::ViewerHost::default());
    let viewer_host = Arc::clone(&viewers);

    let limit_watch = Arc::clone(&runtime);
    let lsp_update = Arc::clone(&lsp);
    // The app's update: what a confirmed "Restart to update" starts once the app has ended.
    let updates = Arc::new(updates::Updates::default());
    let exit_updates = Arc::clone(&updates);
    let app = protocols(tauri::Builder::default(), Arc::clone(&workspace))
        .manage(state)
        .manage(viewers)
        .manage(Arc::clone(&runtime))
        .manage(workspace)
        // Unsaved text, kept until it is saved or discarded.
        .manage(Arc::new(workspace::drafts::Drafts::new(drafts_dir)))
        .manage(office)
        .manage(shells)
        .manage(Arc::clone(&lsp))
        // MCP registries: the known ones on until the user turns them off; nothing asked at the start.
        .manage(Arc::new(registry::Registries::default()))
        // The app's own updates (updates.rs): the plugin's commands are in no capability, the page
        // reaches them through the app's own.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates)
        .manage(Arc::clone(&browser))
        .manage(Arc::new(notifications::Attention::default()))
        .manage(tray::TrayState::default())
        .manage(window_state::Keeper::default())
        .manage(quit::Pending::default())
        .manage(Arc::clone(&instance))
        .manage(git_view)
        .invoke_handler(specta.invoke_handler())
        .on_menu_event(tray::on_menu);
    // macOS: the menu bar's own menus (app_menu.rs), in place of Tauri's default one, and the
    // page's process followed (WebView2 tells it on the webview itself, window.rs).
    #[cfg(target_os = "macos")]
    let app = app.menu(app_menu::build).on_web_content_process_terminate(window::page_process_ended);
    let app = app
        .setup(move |app| {
            specta.mount_events(app);
            git_profiles::tell(app.handle(), &profiles.0, &profiles.1);
            // Off unless the user turned it on; then only while the user is at the window.
            let at_window = app.handle().clone();
            git::fetcher::start(&profiles.0, &profiles.1, Box::new(move || notifications::in_front(&at_window)));
            // An error returned from setup panics inside Tauri; end the app cleanly instead.
            if let Err(e) = window::create_main(app, webview_dir.clone(), &viewer_host) {
                tracing::error!("{e:#}");
                app.handle().exit(1);
                return Ok(());
            }
            let handle = app.handle().clone();
            if let Err(e) = show_event.and_then(|event| event.listen(move || tray::show_on_request(&handle))) {
                tracing::warn!(error = %e, "a second start cannot show this window");
            }
            tray::follow_setting(app.handle(), &limit_watch);
            limit_watch.account_events.connect(app.handle());
            accounts::AccountEvents::follow_facts(app.handle(), limit_watch.adapter.account_facts());
            limits::start(app.handle(), &limit_watch);
            lsp_manager::update_by_themselves(&lsp_update, &limit_watch.store);
            // A release build asks the release feed at its start and every few hours.
            updates::start(app.handle());
            Ok(())
        })
        .build(context())
        .context("cannot build the Tauri app")?;
    let code = app.run_return(move |app, event| match event {
        // The window never closes by itself: it goes to the tray (tray.rs), or the quit flow asks
        // and ends the app (quit.rs). So nothing here stops an exit: one without the user's quit
        // (the window is gone, the system shuts down) has nobody left to ask.
        tauri::RunEvent::WindowEvent { label, event, .. } if label == window::MAIN_LABEL => match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                window_state::keep(app);
                if tray::keeps(app, &runtime) {
                    tray::hide_main(app, &runtime);
                } else {
                    quit::request(app);
                }
            }
            // The pane's own windows follow the main window; its place is kept.
            tauri::WindowEvent::Moved(_) => {
                browser.window_moved();
                window_state::changed(app);
            }
            tauri::WindowEvent::Resized(_) => {
                browser.window_resized(app);
                window_state::changed(app);
            }
            tauri::WindowEvent::ThemeChanged(_) => look::follow(app),
            tauri::WindowEvent::Focused(true) => look::activated(app),
            _ => {}
        },
        // macOS: a click on the Dock icon, or another start through Finder, while the window is in
        // the tray (the system keeps one instance of an app bundle and tells it so).
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { has_visible_windows: false, .. } => tray::show_main(app),
        tauri::RunEvent::Exit => {
            // Also an exit that is not the user's quit: the window goes and never comes back from
            // here, and another start waits for the end.
            quit::leave(app, &runtime);
            quit::hide(app);
            // Shells first: their jobs end them and everything they started at once.
            exit_shells.close_all();
            exit_office.close();
            notifications::clear_on_exit(app);
            // The browser processes end before the app does; what is not kept is deleted.
            browser.shutdown();
            lsp.shutdown();
            runtime.shutdown_blocking();
        }
        _ => {}
    });
    tracing::info!(code, "Monolith exiting");
    // Another start may take this one's place now; the restart into an update is one (updates.rs).
    drop(instance);
    match exit_updates.take_restart() {
        Some(restart) => updates::finish(restart, log_guard),
        None => drop(log_guard),
    }
    Ok(code)
}

/// The custom protocols Tauri serves: `monolith-fs` only. The viewer origin is deliberately
/// not one of them (viewproto.rs): a host Tauri serves is a local IPC origin, and frames
/// there would reach every command `main` has. The ACL tests build the app
/// through this function (ipc/acl.rs).
fn protocols<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
    workspace: Arc<monolith_workspace::Workspace>,
) -> tauri::Builder<R> {
    fsproto::register(builder, workspace)
}

/// The bundled `conpty.dll` next to the executable when its console host is there too.
fn bundled_conpty() -> Option<std::path::PathBuf> {
    use monolith_adapter_claude::console::{ConptyPreference, bundled_files_present};
    match ConptyPreference::beside_current_exe() {
        ConptyPreference::Bundled(dll) if bundled_files_present(&dll) => Some(dll),
        _ => None,
    }
}

/// The app's config, assets and ACL as tauri-build resolved them (capabilities/, build.rs);
/// generic so the ACL tests can build the same app on the mock runtime (ipc/acl.rs).
fn context<R: tauri::Runtime>() -> tauri::Context<R> {
    tauri::generate_context!()
}

/// Debug builds keep `src/lib/ipc/bindings.ts` in step with the commands.
#[cfg(debug_assertions)]
fn export_dev_bindings(specta: &tauri_specta::Builder<tauri::Wry>) {
    match ipc::bindings::export(specta, std::path::Path::new(ipc::bindings::PATH)) {
        Ok(true) => tracing::info!("TypeScript bindings regenerated"),
        Ok(false) => {}
        Err(e) => tracing::warn!(error = %e, "cannot export the TypeScript bindings"),
    }
}
