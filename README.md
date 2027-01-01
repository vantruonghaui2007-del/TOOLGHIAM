# VoxStudy — Extension Tự Động Ghi Âm & Thư Viện Ôn Luyện (Chrome / Edge / Cốc Cốc)

Extension chuẩn **Manifest V3** tự động phát hiện khi trang web phát âm thanh, tự tách từng đoạn nghe riêng biệt và lưu gọn vào **Thư viện cục bộ trong Extension (`IndexedDB`)** để ôn luyện bất cứ lúc nào (tối ưu cho luyện nghe **Aptis**).

## Tính năng chính

- **Tự động phát hiện âm thanh (Auto-VOX) & Tách từng đoạn riêng**:
  - Bấm **Bật Giám Sát Tự Động** (hoặc phím tắt `Alt + Shift + W`) **1 lần duy nhất** trên tab học/luyện đề.
  - Tự động bắt đầu ghi khi âm lượng vượt ngưỡng (dB) và tự chốt thành 1 file riêng khi im lặng quá thời gian cài đặt (mặc định `3.5 giây`), sau đó tự quay lại trạng thái chờ đoạn kế tiếp.
  - Tự động bỏ qua các tiếng ồn/click/bíp ngắn hơn `1.5 giây` để thư viện luôn sạch sẽ.
  - Vẫn nghe tiếng bài học bình thường qua loa/tai nghe trong khi ghi.
- **Thư viện Ôn luyện tích hợp (`library.html`)**:
  - Tự động nhóm các đoạn nghe theo **Buổi học / Ngày / Trang web**.
  - Trình phát chuyên dụng cho luyện nghe: chỉnh tốc độ (`0.75x`, `0.9x`, `1x`, `1.25x`, `1.5x`), tua nhanh `-5s / +5s`, lặp lại 1 đoạn (**Loop**), tự động phát tiếp, hỗ trợ phím tắt `Space` và `← / →`.
  - Đổi tên nhanh từng đoạn (VD: `Part 1 - Q3`), **đánh dấu sao câu khó**, viết **ghi chú / đáp án / từ vựng mới**, và tìm kiếm toàn văn.
  - Xuất file cục bộ 100% offline sang **`.mp3`**, **`.wav`**, hoặc **`.webm`** khi muốn chép sang điện thoại.
- **Linh hoạt cả Listening & Speaking**:
  - Mặc định **Chỉ Tab** (không dính tạp âm phòng khi luyện nghe).
  - Hỗ trợ **Tab + Mic** hoặc **Chỉ Mic** khi muốn tự luyện Speaking.

---

## Cài đặt & Sử dụng trên trình duyệt

### 1. Build bản Extension
```bash
npm install
npm run build
```
Sau khi chạy lệnh trên, thư mục `dist/` sẽ chứa bản extension hoàn chỉnh.

### 2. Nạp vào Chrome / Edge / Brave / Cốc Cốc
1. Mở trang quản lý extension: `chrome://extensions` (hoặc `edge://extensions`).
2. Bật chế độ **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `dist/`.
4. Ghim (Pin) biểu tượng **VoxStudy** lên thanh công cụ trình duyệt để tiện theo dõi trạng thái (`WAIT` / `REC` / số đoạn đã tách).

### 3. Quy trình dùng trong buổi học
1. Mở tab lớp học hoặc trang bài nghe Aptis.
2. Bấm biểu tượng **VoxStudy** -> bấm **Bật Giám Sát Tự Động** (hoặc nhấn `Alt + Shift + W`).
3. Căn nhẹ thanh trượt **Ngưỡng dB** sao cho vạch vàng nằm dưới mức âm thanh khi bài nghe phát (thường `-45 dB` là đẹp).
4. Học bình thường — mỗi đoạn nghe sẽ tự động được tách và lưu gọn vào **Thư viện**.
5. Khi muốn ôn lại, bấm **Thư viện** ngay trên popup để nghe lại với tốc độ tùy chỉnh và ghi chú đáp án.

---

## Kiểm thử
```bash
npm test
```
