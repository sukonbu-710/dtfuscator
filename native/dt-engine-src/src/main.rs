use serde_json::{json, Value};
use std::io::{Read, Write};

mod fast_alloc {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::cell::RefCell;

    const CLASSES: &[usize] = &[
        16, 32, 48, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 640, 768, 896,
        1024, 1280, 1536, 2048, 3072, 4096, 6144, 8192, 12288, 16384, 24576, 32768, 49152, 65536,
    ];
    const N: usize = CLASSES.len();

    const SMALL: [u8; 33] = [
        0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 12, 12, 13, 13, 13, 13, 14,
        14, 14, 14, 15, 15, 15, 15,
    ];

    #[derive(Clone, Copy)]
    struct ClassState {
        free_head: usize,
        chunk: usize,
        chunk_end: usize,
    }

    const EMPTY: ClassState = ClassState {
        free_head: 0,
        chunk: 0,
        chunk_end: 0,
    };

    thread_local! {
        static STATE: RefCell<[ClassState; N]> = const { RefCell::new([EMPTY; N]) };
    }

    fn class_of(size: usize) -> Option<usize> {
        if size <= 512 {
            Some(SMALL[(size + 15) / 16] as usize)
        } else if size > 65536 {
            None
        } else {
            Some(CLASSES.partition_point(|&c| c < size))
        }
    }

    pub struct FastAlloc;

    unsafe impl GlobalAlloc for FastAlloc {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            if layout.align() > 16 {
                return System.alloc(layout);
            }
            let size = layout.size().max(16);
            let idx = match class_of(size) {
                Some(i) => i,
                None => return System.alloc(layout),
            };
            let class = CLASSES[idx];
            STATE.with(|cell| {
                let mut states = cell.borrow_mut();
                let st = &mut states[idx];
                let ptr = if st.free_head != 0 {
                    let ptr = st.free_head;
                    st.free_head = *(ptr as *const usize);
                    ptr
                } else {
                    if st.chunk_end - st.chunk < class {

                        let chunk_size = (class * 256).max(1 << 20);
                        let chunk_layout =
                            Layout::from_size_align(chunk_size, 4096).unwrap();
                        let mem = System.alloc(chunk_layout);
                        if mem.is_null() {
                            return std::ptr::null_mut();
                        }
                        st.chunk = mem as usize;
                        st.chunk_end = st.chunk + chunk_size;
                    }
                    let ptr = st.chunk;
                    st.chunk += class;
                    ptr
                };
                ptr as *mut u8
            })
        }

        unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
            if layout.align() > 16 {
                System.dealloc(ptr, layout);
                return;
            }
            let size = layout.size().max(16);
            let idx = match class_of(size) {
                Some(i) => i,
                None => {
                    System.dealloc(ptr, layout);
                    return;
                }
            };
            STATE.with(|cell| {
                let mut states = cell.borrow_mut();
                let st = &mut states[idx];
                *(ptr as *mut usize) = st.free_head;
                st.free_head = ptr as usize;
            });
        }
    }
}

#[global_allocator]
static ALLOC: fast_alloc::FastAlloc = fast_alloc::FastAlloc;

fn main() {
    let _t0 = std::time::Instant::now();
    let mut input = String::new();
    if std::io::stdin().read_to_string(&mut input).is_err() {
        std::process::exit(2);
    }
    let req: Value = match serde_json::from_str(&input) {
        Ok(v) => v,
        Err(_) => std::process::exit(2),
    };
    if std::env::var("DT_ENGINE_TIMING").is_ok() {
        eprintln!("[timing] main.json_in {:?}", _t0.elapsed());
    }
    let op = req.get("op").and_then(|v| v.as_str()).unwrap_or("");
    let resp: Value = match op {
        "ping" => json!({ "ok": true, "result": "dt-engine/1" }),
        "obfuscateRaw" => {
            let code = req.get("code").and_then(|v| v.as_str()).unwrap_or("");
            let options = req.get("options").cloned().unwrap_or_else(|| json!({}));
            match dt_engine::pipeline::obfuscate_raw(code, &options) {
                Ok(result) => json!({ "ok": true, "result": result }),
                Err(e) => json!({
                    "ok": false,
                    "error": { "code": e.code, "message": e.message, "details": e.details }
                }),
            }
        }
        "buildGenericInterpreter" => {
            let options = req.get("options").cloned().unwrap_or_else(|| json!({}));
            json!({ "ok": true, "result": dt_engine::reg_vm_gen::build_generic_interpreter(&options) })
        }
        "wrapDecoy" => {
            let code = req.get("code").and_then(|v| v.as_str()).unwrap_or("");
            let fp = req.get("fingerprintId").and_then(|v| v.as_str());
            match dt_engine::pipeline::wrap_with_decoy(code, fp) {
                Ok(result) => json!({ "ok": true, "result": result }),
                Err(m) => json!({ "ok": false, "error": { "code": "DECOY_ERROR", "message": m } }),
            }
        }
        "prologue" => {
            let target = req.get("target").and_then(|v| v.as_str()).unwrap_or("luau");
            match dt_engine::pipeline::obfuscated_prologue(target) {
                Ok(result) => json!({ "ok": true, "result": result }),
                Err(m) => json!({ "ok": false, "error": { "code": "PROLOGUE_ERROR", "message": m } }),
            }
        }
        "validate" => {
            let code = req.get("code").and_then(|v| v.as_str()).unwrap_or("");
            json!({ "ok": true, "result": dt_engine::validate::validate(code) })
        }
        _ => std::process::exit(2),
    };
    let _t1 = std::time::Instant::now();
    let out = serde_json::to_string(&resp).unwrap_or_else(|_| "{\"ok\":false}".into());
    if std::env::var("DT_ENGINE_TIMING").is_ok() {
        eprintln!("[timing] main.json_out {:?}", _t1.elapsed());
    }
    let stdout = std::io::stdout();
    let mut lock = stdout.lock();
    let _ = lock.write_all(out.as_bytes());
    let _ = lock.write_all(b"\n");
    let _ = lock.flush();

    std::process::exit(0);
}
