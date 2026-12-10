//! Windows DPAPI 密钥保护：把 API Key 以当前用户身份加密后落库。
//! 独立实现，不改动参考工程文件。

use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::ptr;
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};

fn to_b64(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

fn from_b64(s: &str) -> Result<Vec<u8>, String> {
    STANDARD.decode(s.as_bytes()).map_err(|e| format!("base64 解码失败: {e}"))
}

pub fn protect(plain: &str) -> Result<String, String> {
    if plain.is_empty() {
        return Ok(String::new());
    }
    let mut data = plain.as_bytes().to_vec();
    unsafe {
        let blob_in = CRYPT_INTEGER_BLOB {
            cbData: data.len() as u32,
            pbData: data.as_mut_ptr(),
        };
        let mut blob_out = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        let ok = CryptProtectData(
            &blob_in,
            ptr::null(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut blob_out,
        );
        if ok == 0 {
            return Err("DPAPI 加密失败（CryptProtectData）".into());
        }
        let bytes = std::slice::from_raw_parts(blob_out.pbData, blob_out.cbData as usize).to_vec();
        LocalFree(blob_out.pbData as *mut core::ffi::c_void);
        Ok(to_b64(&bytes))
    }
}

pub fn unprotect(enc: &str) -> Result<String, String> {
    if enc.is_empty() {
        return Ok(String::new());
    }
    let mut data = from_b64(enc)?;
    unsafe {
        let blob_in = CRYPT_INTEGER_BLOB {
            cbData: data.len() as u32,
            pbData: data.as_mut_ptr(),
        };
        let mut blob_out = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        let mut descr: *mut u16 = ptr::null_mut();
        let ok = CryptUnprotectData(
            &blob_in,
            &mut descr,
            ptr::null(),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut blob_out,
        );
        if ok == 0 {
            return Err("DPAPI 解密失败（CryptUnprotectData）".into());
        }
        if !descr.is_null() {
            LocalFree(descr as *mut core::ffi::c_void);
        }
        let bytes = std::slice::from_raw_parts(blob_out.pbData, blob_out.cbData as usize).to_vec();
        LocalFree(blob_out.pbData as *mut core::ffi::c_void);
        String::from_utf8(bytes).map_err(|e| format!("明文非 UTF-8: {e}"))
    }
}

/// 界面只回显尾号
pub fn mask(plain: &str) -> String {
    let n = plain.chars().count();
    if n == 0 {
        return String::new();
    }
    if n <= 8 {
        return "****".to_string();
    }
    let tail: String = plain.chars().skip(n - 4).collect();
    format!("****{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        let enc = protect("sk-test-1234567890").expect("protect");
        assert!(enc.len() > 10);
        let dec = unprotect(&enc).expect("unprotect");
        assert_eq!(dec, "sk-test-1234567890");
        assert_eq!(mask("sk-test-1234567890"), "****7890");
    }
}