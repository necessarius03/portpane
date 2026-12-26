# Bản thử Electron

Đây là mã thử, không phải app thật. Nó trả lời bốn câu hỏi trước khi dựng PortPane:

1. Có đọc được thư mục project của process đang giữ port không, khi chạy trong Electron?
2. Hai trang localhost chạy thành hai tab, chuyển tab có giữ nội dung form không?
3. F12 có mở DevTools của đúng tab không, kể cả trong bản đóng gói?
4. Trang trong tab có bị chặn khỏi lệnh của app và các quyền như camera, vị trí không?

## Chạy

Cần Node.js 22 trở lên.

```
npm install
npm run spike
npm run spike:packaged
```

Mỗi lần chạy mất khoảng 15 giây, một cửa sổ tự mở rồi tự đóng. Lần đầu lâu hơn vì phải tải Electron.
Kết quả và ảnh chụp DevTools nằm trong `spike/results/`.

Muốn tự bấm thử: `npm run spike:look`, rồi dùng Ctrl+1, Ctrl+2 và F12.

## Kết quả

| Hệ | Bản thường | Bản đóng gói |
| --- | --- | --- |
| Windows 11 x64, Electron 45.8.2 | 12/12 | 12/12 |
| macOS | chưa chạy | chưa chạy |
| Linux | chưa chạy | chưa chạy |

Lệnh tắt port trong bản thử chỉ ghi lại lời gọi, không tắt process nào.
