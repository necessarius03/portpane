# PortPane

App desktop nhỏ cho dev: thấy port nào đang chạy, thuộc project nào, mở trang bằng trình duyệt và tắt port bằng một nút.

![Danh sách port, chia nhóm Project và Database](docs/screenshot.png)

- **Nhận ra project.** Thay vì một loạt `node.exe` giống nhau, bạn thấy `shop-web`, `shop-api`, PostgreSQL.
- **Tắt port an toàn.** App kiểm tra đúng process trước khi tắt, không đụng tới process của hệ điều hành, và báo nếu PM2 hay nodemon chạy lại server.
- **Tìm port trống.** Gõ một số port, app cho biết port đó đang trống hay ai đang dùng.
- **Nhỏ gọn.** Một cửa sổ 340×360, để được ở góc màn hình.

## Cài đặt

Tải bộ cài cho Windows, macOS hoặc Linux ở mục Releases của repo này.

### Mở lần đầu

Các bản đầu chưa có chữ ký số, nên hệ điều hành sẽ cảnh báo.

- **Windows:** ở cửa sổ "Windows protected your PC", chọn **More info**, rồi **Run anyway**.
- **macOS:** mở app một lần, sau đó vào **System Settings > Privacy & Security** và chọn **Open Anyway**.
- **Linux:** cho phép file AppImage chạy: `chmod +x PortPane_*.AppImage`. Bản `.deb` cần thư viện WebKitGTK 4.1, thường được cài kèm.

## Cách dùng

- Rê chuột vào một dòng để mở trang bằng trình duyệt hoặc tắt port. Khi tắt, app hỏi lại ngay tại dòng đó.
- Bấm vào dòng để xem process, thư mục, lệnh chạy và địa chỉ trong mạng LAN.
- Nhóm **Khác** thu gọn sẵn. Port của hệ điều hành chỉ hiện khi bật trong Cài đặt.
- Phím tắt: Ctrl+F hoặc Command+F để tìm, Esc để huỷ hoặc quay lại.

## App đọc những gì

Mọi thứ ở lại trên máy bạn. App không gửi dữ liệu nào ra ngoài.

- Danh sách port TCP đang mở và process giữ port.
- Tên, thời điểm bắt đầu, thư mục đang chạy, file chương trình và lệnh chạy của các process đó.
- Tên file trong thư mục của process và các thư mục cha, để tìm `package.json`, `.csproj`, `.git` và các dấu hiệu project khác.
- Một request `GET /` tới mỗi port mới trên máy này, trừ database và port hệ thống, để biết port đó có trang web không.

Cài đặt và vị trí cửa sổ nằm trong thư mục dữ liệu riêng của app.

### Khi nào cần quyền admin

App chạy bằng quyền thường. Trên Windows, muốn tắt process có quyền cao hơn thì bạn chọn **Mở lại bằng quyền admin**. Trên macOS và Linux, app chỉ báo thiếu quyền và không tự chạy bằng root.

## Giới hạn

- Port do Docker hoặc WSL giữ chỉ xem được, vì server thật nằm bên trong.
- Không đọc được thư mục của process có quyền cao hơn, nên app hiện tên process thay cho tên project.
- Chỉ theo dõi TCP, không theo dõi UDP.

## Tự build

Cần Node.js 22.18 trở lên, Rust 1.95 trở lên và [các gói Tauri yêu cầu](https://v2.tauri.app/start/prerequisites/). macOS và Linux cần thêm libclang.

```
npm install
npm run dev
```

| Lệnh | Việc |
| --- | --- |
| `npm test` | Test nhỏ của giao diện và phần Rust |
| `npm run build` | Tạo file chạy, không đóng gói |
| `npm run test:e2e` | Mở app đã build và thử với server thật, chỉ trên Windows |
| `npm run dist` | Tạo bộ cài trong `src-tauri/target/release/bundle` |

### Mã nguồn

- `src-tauri/src/scan.rs`: quét port và ghép với process, project.
- `src-tauri/src/stop.rs`: các kiểm tra trước khi tắt và việc tắt port.
- `src-tauri/src/core.rs`: giữ danh sách luôn mới và báo cho giao diện.
- `src-tauri/capabilities/main.json`: những lệnh giao diện được gọi.
- `ui/`: giao diện, viết bằng React.

## Giấy phép

[MIT](LICENSE)
