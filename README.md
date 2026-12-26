# PortPane

App desktop cho dev: thấy port nào đang chạy, thuộc project nào, xem trang ngay trong app và tắt port bằng một nút.

![Danh sách port bên trái, trang đang xem bên phải](docs/screenshot.png)

- **Nhận ra project.** Thay vì một loạt `node.exe` giống nhau, bạn thấy `shop-web`, `shop-api`, PostgreSQL.
- **Xem trang theo tab.** Chuyển tab không tải lại trang. Có F12, khung mobile 390 px và tablet 768 px.
- **Tắt port an toàn.** App kiểm tra đúng process trước khi tắt, không đụng tới process của hệ điều hành, và báo nếu PM2 hay nodemon chạy lại server.
- **Tự tải lại.** Server tắt thì tab chờ, server chạy lại thì trang tự hiện.

## Cài đặt

Tải bộ cài cho Windows, macOS hoặc Linux ở mục Releases của repo này.

### Mở lần đầu

Các bản đầu chưa có chữ ký số, nên hệ điều hành sẽ cảnh báo.

- **Windows:** ở cửa sổ "Windows protected your PC", chọn **More info**, rồi **Run anyway**.
- **macOS:** mở app một lần, sau đó vào **System Settings > Privacy & Security** và chọn **Open Anyway**.
- **Linux:** cho phép file AppImage chạy: `chmod +x PortPane-*.AppImage`.

## Phím tắt

| Phím | Việc |
| --- | --- |
| F12, hoặc Option+Command+I trên macOS | Mở DevTools của tab đang xem |
| Ctrl+R, F5, hoặc Command+R | Tải lại trang |
| Ctrl+L, hoặc Command+L | Sửa địa chỉ |

## App đọc những gì

Mọi thứ ở lại trên máy bạn. App không gửi dữ liệu nào ra ngoài.

- Danh sách port TCP đang mở và process giữ port, bằng `netstat`, `lsof` hoặc `ss`.
- Tên, thời điểm bắt đầu, thư mục đang chạy, file chương trình và lệnh chạy của các process đó.
- Tên file trong thư mục của process và các thư mục cha, để tìm `package.json`, `.csproj`, `.git` và các dấu hiệu project khác.
- Một request `GET /` tới mỗi port mới, trừ database và port hệ thống, để biết port đó có trang web không.

Cài đặt, các tab đang mở và cookie nằm trong thư mục dữ liệu riêng của app.

### Khi nào cần quyền admin

App chạy bằng quyền thường. Trên Windows, muốn tắt process có quyền cao hơn thì bạn chọn **Mở lại bằng quyền admin**. Trên macOS và Linux, app chỉ báo thiếu quyền và không tự chạy bằng root.

## Giới hạn

- Google không cho đăng nhập trong app nhúng trình duyệt. Trang đăng nhập Google sẽ mở bằng trình duyệt của bạn.
- Trang trong tab không dùng được camera, micro, vị trí và thông báo. Cần thử các quyền này thì bấm nút mở bằng trình duyệt.
- Port do Docker hoặc WSL giữ chỉ xem được, vì server thật nằm bên trong.

## Tự build

Cần Node.js 22.18 trở lên.

```
npm install
npm start
```

| Lệnh | Việc |
| --- | --- |
| `npm test` | Test nhỏ, không mở cửa sổ |
| `npm run test:e2e` | Mở app thật và thử với server thật, khoảng 30 giây |
| `npm run test:packaged` | Như trên, với bản đóng gói |
| `npm run dist` | Tạo bộ cài trong `release/` |

### Mã nguồn

- `src/main/scan`: quét port, đọc process, nhận diện project.
- `src/main/stop-port.ts`: các kiểm tra trước khi tắt và việc tắt port.
- `src/main/tabs.ts`: các trang web, DevTools, chứng chỉ.
- `src/renderer`: giao diện.
- `src/shared`: kiểu dữ liệu chung giữa hai phần.

## Giấy phép

[MIT](LICENSE)
