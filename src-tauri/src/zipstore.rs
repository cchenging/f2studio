//! G-16 诊断包：最小 ZIP 打包器（仅 STORE，不引入新依赖）。
//!
//! 诊断包里的内容是可读文本（info / 通道清单 / 失败任务 / 日志尾部），
//! 压不压缩对体积影响不大，因此用最简单、最不容易出错的「存储」方式写标准 ZIP：
//! 本地文件头 + 中央目录 + EOCD，文件名带 UTF-8 标志位。
use chrono::{Datelike, Local, Timelike};

fn put_u16(out: &mut Vec<u8>, v: u16) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn put_u32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

/// IEEE 802.3 CRC32（ZIP 校验用），逐字节查表。
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn dos_now() -> (u16, u16) {
    let n = Local::now();
    let year = n.year().clamp(1980, 2107) as u16;
    let date = ((year - 1980) << 9) | ((n.month() as u16) << 5) | (n.day() as u16);
    let time = ((n.hour() as u16) << 11) | ((n.minute() as u16) << 5) | ((n.second() as u16) / 2);
    (time, date)
}

/// 把若干 (文件名, 内容) 打成 ZIP 字节流。文件名用正斜杠、UTF-8。
pub fn build(entries: &[(&str, Vec<u8>)]) -> Result<Vec<u8>, String> {
    if entries.len() > u16::MAX as usize {
        return Err("诊断包条目过多".into());
    }
    let (time, date) = dos_now();
    let mut out: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();

    for (name, data) in entries {
        if name.is_empty() || name.len() > u16::MAX as usize {
            return Err("诊断包文件名非法".into());
        }
        let name_bytes = name.as_bytes();
        let size = u32::try_from(data.len()).map_err(|_| "诊断包单文件过大")?;
        let offset = u32::try_from(out.len()).map_err(|_| "诊断包体积过大")?;
        let crc = crc32(data);

        // 本地文件头
        put_u32(&mut out, 0x0403_4b50);
        put_u16(&mut out, 20); // version needed
        put_u16(&mut out, 0x0800); // UTF-8 文件名
        put_u16(&mut out, 0); // method = store
        put_u16(&mut out, time);
        put_u16(&mut out, date);
        put_u32(&mut out, crc);
        put_u32(&mut out, size);
        put_u32(&mut out, size);
        put_u16(&mut out, name_bytes.len() as u16);
        put_u16(&mut out, 0); // extra len
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(data);

        // 中央目录记录
        put_u32(&mut central, 0x0201_4b50);
        put_u16(&mut central, 20); // version made by
        put_u16(&mut central, 20); // version needed
        put_u16(&mut central, 0x0800);
        put_u16(&mut central, 0);
        put_u16(&mut central, time);
        put_u16(&mut central, date);
        put_u32(&mut central, crc);
        put_u32(&mut central, size);
        put_u32(&mut central, size);
        put_u16(&mut central, name_bytes.len() as u16);
        put_u16(&mut central, 0); // extra len
        put_u16(&mut central, 0); // comment len
        put_u16(&mut central, 0); // disk start
        put_u16(&mut central, 0); // internal attr
        put_u32(&mut central, 0); // external attr
        put_u32(&mut central, offset);
        central.extend_from_slice(name_bytes);
    }

    let cd_offset = u32::try_from(out.len()).map_err(|_| "诊断包体积过大")?;
    let cd_size = u32::try_from(central.len()).map_err(|_| "诊断包体积过大")?;
    out.extend_from_slice(&central);

    // EOCD
    put_u32(&mut out, 0x0605_4b50);
    put_u16(&mut out, 0);
    put_u16(&mut out, 0);
    put_u16(&mut out, entries.len() as u16);
    put_u16(&mut out, entries.len() as u16);
    put_u32(&mut out, cd_size);
    put_u32(&mut out, cd_offset);
    put_u16(&mut out, 0);
    Ok(out)
}

/// 解析 STORE 方式写出的 ZIP（自检与单测用）。
#[cfg(test)]
pub fn read_entries(zip: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    fn u16_at(b: &[u8], i: usize) -> Result<u16, String> {
        b.get(i..i + 2)
            .map(|s| u16::from_le_bytes([s[0], s[1]]))
            .ok_or_else(|| "ZIP 截断".to_string())
    }
    fn u32_at(b: &[u8], i: usize) -> Result<u32, String> {
        b.get(i..i + 4)
            .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
            .ok_or_else(|| "ZIP 截断".to_string())
    }
    let mut out = Vec::new();
    let mut i = 0usize;
    while i + 30 <= zip.len() && u32_at(zip, i)? == 0x0403_4b50 {
        let method = u16_at(zip, i + 8)?;
        if method != 0 {
            return Err("只支持 STORE 方式".into());
        }
        let crc = u32_at(zip, i + 14)?;
        let csize = u32_at(zip, i + 18)? as usize;
        let name_len = u16_at(zip, i + 26)? as usize;
        let extra_len = u16_at(zip, i + 28)? as usize;
        let name_start = i + 30;
        let data_start = name_start + name_len + extra_len;
        let data_end = data_start + csize;
        if data_end > zip.len() {
            return Err("ZIP 数据截断".into());
        }
        let name = String::from_utf8_lossy(&zip[name_start..name_start + name_len]).to_string();
        let data = zip[data_start..data_end].to_vec();
        if crc32(&data) != crc {
            return Err(format!("CRC 不匹配：{name}"));
        }
        out.push((name, data));
        i = data_end;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32_known_vector() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    }

    #[test]
    fn zip_roundtrip_and_eocd() {
        let entries = vec![
            ("info.json", b"{\"ok\":true}".to_vec()),
            ("logs/尾部.txt", "中文日志行\n".as_bytes().to_vec()),
        ];
        let zip = build(&entries).unwrap();
        // EOCD 在末尾 22 字节
        let tail = &zip[zip.len() - 22..];
        assert_eq!(&tail[..4], &[0x50, 0x4b, 0x05, 0x06]);
        assert_eq!(&tail[10..12], &(2u16).to_le_bytes());
        let parsed = read_entries(&zip).unwrap();
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].0, "info.json");
        assert_eq!(parsed[0].1, entries[0].1);
        assert_eq!(parsed[1].0, "logs/尾部.txt");
        assert_eq!(parsed[1].1, entries[1].1);
    }
}
