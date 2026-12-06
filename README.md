# MyBrowser

แอพ desktop สำหรับทดสอบเว็บและโปรแกรม เขียนด้วย **Rust** ([Tauri](https://tauri.app)) ใช้ได้บน Windows, macOS และ Linux

## ความสามารถ

- **จำลองอุปกรณ์**: iPhone, Pixel, Galaxy, iPad, Laptop, Desktop หรือกำหนดขนาดเอง หมุนจอได้ ซูมได้
- **หลายจอพร้อมกัน**: ดูมือถือ แท็บเล็ต และ Laptop ข้างกันในหน้าต่างเดียว
- **DevTools ในตัว** (F12)
  - Console: ดู `console.log/info/warn/error`, error ที่ไม่ได้ดักจับ และ Promise rejection
  - Network: ทุก request (HTML, JS, CSS, รูป, API) พร้อม status, ประเภท, ขนาด และเวลา
  - รันคำสั่ง JavaScript ในหน้าเว็บที่ทดสอบได้ทันที
- **Auto Click** (แท็บ 🖱 ใน DevTools)
  - ตั้งเวลาคลิก: เพิ่มได้หลาย action แต่ละ action ตั้งได้ว่าคลิกอะไร กี่ครั้ง ถี่แค่ไหน และเริ่มเมื่อไร
  - บันทึก & เล่นซ้ำ: บันทึกการคลิกและพิมพ์ แล้วเล่นซ้ำหลายรอบได้
  - สุ่มคลิก (Monkey test): สุ่มกดปุ่ม/ลิงก์ในหน้าเพื่อหา error
- **Web Inspector ตัวเต็ม** (ปุ่ม 🔍 หรือ `Ctrl+Shift+I`): ตรวจ Elements, CSS, Sources, Storage ของหน้าที่ทดสอบได้
- **Proxy ในตัว**: เปิดเว็บที่ปกติห้ามฝังได้ (ลบ `X-Frame-Options` / CSP ให้) และดักจับ console/network ให้อัตโนมัติ โดยไม่ต้องแก้โค้ดเว็บที่ทดสอบ
- รองรับ https ที่ใช้ certificate แบบ self-signed (สำหรับเซิร์ฟเวอร์ทดสอบในเครื่อง)
- จำประวัติ URL และการตั้งค่าไว้

## ติดตั้งเครื่องมือ (ครั้งแรกครั้งเดียว)

1. ติดตั้ง Rust จาก <https://rustup.rs>
2. ติดตั้งส่วนที่ระบบต้องใช้
   - **Windows**: Microsoft C++ Build Tools (เลือก "Desktop development with C++") ส่วน WebView2 มีใน Windows 10/11 อยู่แล้ว
   - **macOS**: รัน `xcode-select --install`
   - **Linux (Ubuntu/Debian)**:
     ```bash
     sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev libayatana-appindicator3-dev librsvg2-dev
     ```

รายละเอียดเพิ่มเติม: <https://tauri.app/start/prerequisites/>

## รันแอพ

```bash
cargo run --release
```

## สร้างไฟล์ติดตั้ง (.exe / .msi / .dmg / .deb / .AppImage)

```bash
cargo install tauri-cli --version "^2" --locked
```

```bash
cargo tauri build
```

ไฟล์ติดตั้งจะอยู่ใน `target/release/bundle/`

### สร้าง .exe สำหรับ Windows จากเครื่อง Linux

```bash
sudo apt install mingw-w64 nsis
```

```bash
rustup target add x86_64-pc-windows-gnu
```

```bash
cargo tauri build --target x86_64-pc-windows-gnu --bundles nsis
```

ได้ตัวติดตั้งที่ `target/x86_64-pc-windows-gnu/release/bundle/nsis/MyBrowser_<เวอร์ชัน>_x64-setup.exe`

ถ้าจะใช้ `mybrowser.exe` แบบไม่ติดตั้ง ต้องวาง `WebView2Loader.dll` (อยู่ในโฟลเดอร์เดียวกัน) ไว้คู่กันเสมอ

หรือให้ GitHub สร้างให้ครบทุกระบบ: ไปที่แท็บ **Actions** → **Build installers** → **Run workflow** แล้วดาวน์โหลดจากส่วน Artifacts

## ลองใช้กับเว็บตัวอย่าง

```bash
python3 examples/demo-server.py
```

แล้วพิมพ์ `localhost:3000` ในช่อง URL ของ MyBrowser

เว็บตัวอย่างนี้ตั้งใจส่ง `X-Frame-Options: DENY` มาด้วย ซึ่งปกติจะฝังไม่ได้ แต่เปิดใน MyBrowser ได้

## Auto Click

เปิด DevTools (F12) แล้วไปที่แท็บ **🖱 Auto Click**

### ตั้งเวลาคลิก

แต่ละแถวคือ 1 action กด **＋ เพิ่ม action** เพื่อเพิ่มแถว

| ช่อง | ความหมาย |
|---|---|
| 🎯 / ช่อง selector | กด 🎯 แล้วคลิก element ในหน้าเว็บเพื่อเลือก หรือพิมพ์ CSS selector เอง เช่น `#buy`, `button.submit` |
| จำนวน | คลิกกี่ครั้ง (`0` = คลิกไปเรื่อย ๆ จนกดหยุด) |
| ทุก | ความถี่ เป็น ms, วินาที หรือนาที |
| เริ่ม | **ทันที**, **หลังจาก** X วินาที หรือ **เวลา** ตามนาฬิกา เช่น 14:30:00 (ถ้าเลยเวลาไปแล้วจะเป็นพรุ่งนี้) |

- **▶ เริ่มทั้งหมด** รันทุก action ที่ติ๊กไว้พร้อมกัน แต่ละ action นับเวลาของตัวเอง
- ปุ่ม ▶/■ ท้ายแถวใช้เริ่มหรือหยุดทีละ action
- ช่องสถานะแสดงเวลานับถอยหลังและจำนวนที่คลิกไปแล้ว
- ถ้าติ๊ก "หยุดเมื่อหา element ไม่เจอ" ไว้ action จะหยุดเองเมื่อหา element ไม่เจอ
- ความถี่นับจากเวลาเริ่ม จึงไม่คลาดเคลื่อนสะสม ตั้งได้เร็วสุด 10 ms
- การตั้งค่าถูกจำไว้ เปิดแอพครั้งหน้ายังอยู่

### บันทึก & เล่นซ้ำ

1. กด **● บันทึก** แล้วคลิกหรือพิมพ์ในหน้าเว็บตามปกติ (บันทึกต่อได้แม้จะเปลี่ยนหน้า)
2. กด **■ หยุดบันทึก**
3. ตั้งจำนวน **รอบ** และเวลา **เว้น** ระหว่างขั้น แล้วกด **▶ เล่น**

กด ⧉ คัดลอก / ⇩ นำเข้า เพื่อเก็บหรือแชร์ขั้นตอนเป็น JSON

### สุ่มคลิก (Monkey test)

ตั้งจำนวนและความถี่ แล้วกด ▶ เริ่ม ถ้าไม่อยากให้กดลิงก์ที่ออกไปเว็บอื่น ให้ติ๊ก "อยู่ในเว็บเดิม" ไว้ error ที่เจอจะแสดงในแท็บ Console

ถ้ามี element ที่ไม่อยากให้สุ่มโดน ให้ใส่ attribute `data-mybrowser-skip` ไว้ (เช่น ปุ่มลบข้อมูล)

> ในโหมดหลายจอ Auto Click จะทำงานกับทุกจอพร้อมกัน

## คีย์ลัด

| คีย์ | ทำอะไร |
|---|---|
| `Ctrl+L` | ไปที่ช่อง URL |
| `Ctrl+R` | โหลดหน้าที่ทดสอบใหม่ |
| `F12` หรือ ``Ctrl+` `` | เปิด/ปิด DevTools ในตัว |
| `Ctrl+Shift+I` | เปิด Web Inspector ตัวเต็ม |
| `Alt+←` / `Alt+→` | ย้อนกลับ / ไปข้างหน้า |
| `↑` / `↓` ในช่องรัน JS | เรียกคำสั่งเก่า |

## หลักการทำงาน

```
หน้าต่างแอพ (Tauri WebView) ──► หน้า UI ของ MyBrowser  (เซิร์ฟเวอร์ในตัว 127.0.0.1:47800)
   │
   └─ เฟรมจำลองอุปกรณ์ ──► http://127.0.0.1:<พอร์ต> ──(Rust proxy)──► เว็บที่ทดสอบ เช่น http://localhost:3000
```

- แต่ละเว็บ (origin) ที่เปิดจะได้พอร์ตของตัวเอง ทำให้ path แบบ `/api/...` ยังใช้ได้ตามปกติ
- proxy ลบ header ที่ห้ามฝัง และฉีด `bridge.js` เข้าไปในหน้า HTML เพื่อส่ง console/error กลับมาที่ UI
- ทุก request ที่ผ่าน proxy จะแสดงในแท็บ Network แบบ real-time
- redirect และลิงก์ที่ไปเว็บอื่นจะถูกเปิดผ่าน proxy ต่อให้อัตโนมัติ
- เซิร์ฟเวอร์ฟังเฉพาะ `127.0.0.1` เครื่องอื่นในเครือข่ายเข้าไม่ได้
- engine ที่ใช้แสดงผลเป็นของระบบ: WebView2 (Chromium) บน Windows, WebKit บน macOS และ Linux

### โหมดเซิร์ฟเวอร์ (ไม่เปิดหน้าต่าง)

ใช้ได้ถ้าอยากเปิดผ่าน Chrome แทน:

```bash
cargo run --release -- --serve 8080
```

แล้วเปิด `http://localhost:8080` (บน Windows ข้อความในโหมดนี้จะไม่แสดงใน terminal เพราะ release build ซ่อนหน้าต่าง console ไว้)

### โหมดเปิดตรง (ปิด Proxy)

ถ้าปิดช่อง **Proxy** เว็บจะถูกเปิดตรงใน iframe จะดู console ได้ก็ต่อเมื่อใส่สคริปต์นี้ในเว็บที่ทดสอบ (ใส่เฉพาะตอนพัฒนาเท่านั้น):

```html
<script src="http://localhost:8080/bridge.js"></script>
```

## ข้อจำกัด

- การจำลองอุปกรณ์เปลี่ยนแค่ขนาดหน้าจอ ยังไม่เปลี่ยน User-Agent และยังไม่จำลอง touch
- ยังไม่รองรับ WebSocket ผ่าน proxy ฟีเจอร์ hot-reload ของ dev server (เช่น Vite, webpack) จึงอาจไม่ทำงาน ให้กดโหลดใหม่เอง
- เว็บที่ตรวจสอบว่าตัวเองถูกฝังใน iframe (frame-busting ด้วย JavaScript) หรือใช้ระบบ login ที่ผูกกับโดเมน อาจทำงานไม่ครบ
- Cookie ของทุกเว็บที่เปิดผ่าน proxy จะอยู่ที่ `127.0.0.1` ร่วมกัน (cookie ไม่แยกตามพอร์ต) ถ้าสองเว็บใช้ชื่อ cookie ซ้ำกันอาจทับกันได้
- การแสดงผลบน Windows (Chromium) กับ macOS/Linux (WebKit) อาจต่างกันเล็กน้อย เหมือนเปิดใน Chrome กับ Safari

## โครงสร้างไฟล์

```
src/main.rs              เปิดหน้าต่างแอพ (Tauri) และโหมด --serve
src/server.rs            เซิร์ฟเวอร์และ proxy (axum + reqwest)
web/index.html           หน้า UI
web/style.css
web/app.js               ตรรกะของ UI: อุปกรณ์, DevTools, Network
web/devices.js           รายการอุปกรณ์ (เพิ่มเองได้)
web/bridge.js            สคริปต์ที่ฉีดเข้าเว็บที่ทดสอบ
tauri.conf.json          ตั้งค่าแอพ (ชื่อ, ไอคอน, ไฟล์ติดตั้ง)
icons/                   ไอคอนแอพ
examples/demo-server.py  เว็บตัวอย่างสำหรับลองใช้
.github/workflows/       สร้างไฟล์ติดตั้งทุกระบบบน GitHub
```

แก้ไฟล์ใน `web/` แล้วต้อง build ใหม่ เพราะไฟล์ถูกฝังในตัวโปรแกรม
