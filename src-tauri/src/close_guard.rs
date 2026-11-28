//! Cierre con archivos sin guardar (F09, D04).
//!
//! El editor avisa al núcleo cuántos archivos tiene modificados. Mientras
//! haya alguno, cerrar la ventana o salir de la app (⌘Q, menú, botón de
//! Windows) se detiene y la interfaz pregunta: Guardar, Conservar borrador o
//! Descartar. Solo después de esa decisión se sale de verdad.
//!
//! Fuera de alcance: una caída o un cierre forzoso del sistema no pasan por
//! aquí; el borrador conservado solo existe si el usuario lo eligió.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use tauri::{AppHandle, Emitter};

/// Evento que pide a la interfaz decidir qué hacer con lo pendiente.
pub const EVENT: &str = "close-guard";

#[derive(Default)]
pub struct Guard {
    unsaved: AtomicUsize,
    confirmed: AtomicBool,
}

impl Guard {
    pub fn set_unsaved(&self, count: usize) {
        self.unsaved.store(count, Ordering::SeqCst);
    }

    pub fn unsaved(&self) -> usize {
        self.unsaved.load(Ordering::SeqCst)
    }

    /// Una petición de cierre debe detenerse si hay trabajo sin decidir.
    pub fn intercept(&self) -> bool {
        !self.confirmed.load(Ordering::SeqCst) && self.unsaved() > 0
    }

    pub fn confirm(&self) {
        self.confirmed.store(true, Ordering::SeqCst);
    }
}

pub static GUARD: Guard = Guard { unsaved: AtomicUsize::new(0), confirmed: AtomicBool::new(false) };

/// Avisa a la interfaz; devuelve si el cierre debe detenerse.
pub fn request(app: &AppHandle) -> bool {
    if !GUARD.intercept() {
        return false;
    }
    let _ = app.emit(EVENT, GUARD.unsaved());
    true
}

#[tauri::command]
pub fn editor_unsaved(count: usize) {
    GUARD.set_unsaved(count);
}

/// La interfaz ya resolvió lo pendiente (guardado, conservado o descartado).
#[tauri::command]
pub fn close_confirmed(app: AppHandle) {
    GUARD.confirm();
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn f09_closing_with_unsaved_files_waits_for_a_decision() {
        let guard = Guard::default();
        assert!(!guard.intercept(), "sin cambios se cierra directamente");
        guard.set_unsaved(2);
        assert!(guard.intercept(), "con archivos sin guardar el cierre espera una decisión");
        guard.set_unsaved(0);
        assert!(!guard.intercept(), "al guardarlo todo vuelve a cerrar sin preguntar");
        guard.set_unsaved(1);
        guard.confirm();
        assert!(!guard.intercept(), "tras decidir, el cierre sigue adelante");
    }
}
