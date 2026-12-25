// OWNED BY: @backend
// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    htung_rust_lib::run()
}
