# BCM

**BCM** là tiền điện tử mã nguồn mở, đào bằng CPU (thuật toán scrypt, tốn bộ nhớ), tổng cung cố định **21 triệu coin**.

> *BCM is an open-source cryptocurrency, CPU-minable (memory-hard scrypt proof-of-work), with a fixed supply of 21 million coins. English summary at the bottom.*

---

## Đặc điểm chính

| Thông số | Giá trị |
|---|---|
| Tổng cung tối đa | 21.000.000 coin (1 coin = 100.000.000 đơn vị nhỏ nhất) |
| Thuật toán đào | Proof-of-Work, scrypt (N=4096, ~4 MB bộ nhớ) |
| Thời gian mỗi khối | Mục tiêu 120 giây |
| Điều chỉnh độ khó | Mỗi khối, trung bình có trọng số 30 khối gần nhất (LWMA) |
| Thưởng khối | (số coin chưa đào) / 2^20, tối thiểu 0,1 coin (thưởng đuôi) |
| Kích thước khối tối đa | 100.000 byte |
| Coinbase tiêu được sau | 100 khối |
| Địa chỉ | 55 chữ số, ký bằng Ed25519 |
| Mô hình | UTXO |
| Cổng P2P mặc định | 8333 |

### Điểm khác biệt

- **Hết hạn UTXO:** coin không được di chuyển sau khoảng **1 năm (262.800 khối) cộng 1 tuần ân hạn** sẽ hết hạn và quay về kho chưa đào. Ví cảnh báo khi coin sắp hết hạn. **Hãy gộp/làm mới coin định kỳ.**
- **Đốt phí:** mỗi giao dịch thường bị đốt một khoản phí bắt buộc theo kích thước, quay về kho chưa đào. Thợ đào chỉ nhận phần phí vượt.
- **Chống rác UTXO:** mỗi đầu ra tối thiểu 3.000 đơn vị (0,00003 coin) và có giá đốt cho mỗi UTXO mới, tăng dần theo số UTXO hiện có.
- **Khóa coin dài hạn:** khóa 3, 5, 8 hoặc 10 năm (tối thiểu 100 coin mỗi đầu ra), có phí khóa đốt về kho chưa đào.
- **Khóa băm (HTLC):** hỗ trợ giao dịch có điều kiện, nền tảng cho hoán đổi nguyên tử.
- **Tên:** thuê tên dễ nhớ theo năm (đăng ký hai bước cam kết, rồi công bố), phí đốt về kho chưa đào.
- **Đấu giá thông điệp:** chốt mỗi 4 khối.
- **Phòng chat trên chuỗi (giao thức 11):** nói, like, unlike, có giá tự động theo độ bận của mạng và cơ chế cấm tăng dần.
- **Cam kết trạng thái và ảnh chụp:** mỗi ngày một khối ghi gốc băm trạng thái đồng thuận, giúp node mới đồng bộ nhanh.
- **Bảo vệ khỏi đảo nhánh sâu:** node từ chối đổi sang chuỗi buộc phải bỏ hơn 100 khối của mình (trừ khi nhánh kia nặng hơn rất nhiều).

---

## Phân bổ ban đầu (premine)

Khối genesis cấp sẵn **1.000.000 coin (khoảng 4,76% tổng cung)**, trừ vào số chưa đào:

| Tên | Số coin | Địa chỉ |
|---|---|---|
| `M` | 200.000 | `5216317657843652648507999425889964464032941543967927979` |
| `M core` | 800.000 | `3064510573263630697342150218690836175398882949702379705` |

**Mục đích sử dụng (theo sách trắng):**

- Ví **M** (200.000 coin): phần của người sáng tạo.
- Ví **M core** (800.000 coin): dành cho việc phát triển BCM, không phải để bán lấy tiền cho cá nhân. Dự kiến chia: airdrop cho người dùng và người chạy node đầu tiên (khoảng 5% premine), quỹ phát triển gồm viết mã, kiểm toán bảo mật, thưởng báo lỗi, máy chủ node khởi đầu (khoảng 60%), và quảng bá (khoảng 15%).

**Minh bạch:** cả hai địa chỉ đều công khai, ai cũng tra được số dư và giao dịch. Coin premine chịu cùng luật hết hạn như mọi coin khác (không ký lại trong khoảng 372 ngày thì quay về kho chưa đào), nên mỗi lần hai ví này làm mới coin là một dấu vết công khai. Danh sách premine nằm trong luật đồng thuận, ai cũng kiểm tra được.

Chi tiết đầy đủ có trong **Sách trắng** (trong Gateway: *Thêm → Sách trắng*).

Các tên `mcore`, `m.core`, `bcm`, `bitcoinm`, `admin`, `support`, `official` được dành riêng cho dự án.

> Dữ liệu premine nằm trong luật đồng thuận (`P.PREMINE` trong mã nguồn). Đổi nó là tạo ra một chain khác.

---

## Cài đặt và chạy

### Yêu cầu

- [Node.js](https://nodejs.org) bản 20 trở lên
- Không cần cài thêm thư viện nào (một file duy nhất)

### Tải mã nguồn

```bash
git clone https://github.com/linekoolcontact-bot/bcm.git
cd bcm
```

### Chạy node (không đào)

```bash
node node.js run --port 8333
```

### Chạy node và đào

```bash
node node.js run --mine --address "ĐỊA_CHỈ_55_CHỮ_SỐ_CỦA_BẠN"
```

Mặc định node tự kết nối tới node seed có sẵn. Muốn thêm node khác: `--peer IP:PORT`.

### Các tùy chọn dòng lệnh

| Tùy chọn | Ý nghĩa |
|---|---|
| `--port N` | Cổng P2P (mặc định 8333) |
| `--peer IP:PORT` | Kết nối thêm một node |
| `--mine` | Bật đào |
| `--address "..."` | Địa chỉ nhận thưởng đào |
| `--threads N` | Số luồng đào |
| `--data tên` | Tên bộ dữ liệu trên đĩa (mặc định `vc`) |
| `--rpc-port N` | Bật RPC ở cổng N |
| `--rpc-host`, `--rpc-allow` | Địa chỉ lắng nghe và danh sách IP được phép gọi RPC |
| `--rpc-user`, `--rpc-pass` | Tài khoản RPC |
| `--public-port N` | Mở cổng web công khai (cổng vào / gateway) |
| `--host-game` | Bật chế độ máy chủ game |
| `--max-reorg N`, `--fork-ratio N` | Tinh chỉnh chính sách đảo nhánh (nâng cao) |
| `--reset-chain` | Đặt chuỗi cũ sang một bên để đồng bộ lại từ mạng (đổi tên, không xóa) |

### Kiểm thử

```bash
node node.js test          # kiểm thử mạng
node node.js test-chain    # kiểm thử lõi chain
node node.js test-rpc      # kiểm thử RPC
node node.js test-host     # kiểm thử máy chủ game
node node.js demo          # chạy thử minh họa
```

---

## Ví và Gateway

- **`BCM_Gateway_3_6_fix.html`**: giao diện web (ví và cổng thông tin chính thức của đội phát triển). Khóa ví **được lưu trong trình duyệt của chính bạn**, không gửi lên máy chủ.
- **`bcm-gateway.html`**: trang vào nhanh, chuyển tới máy chủ gateway.

### Bảo mật ví, đọc kỹ

- **Tuyệt đối không chia sẻ seed hoặc mật khẩu ví** cho bất kỳ ai, kể cả người nhận là đội phát triển. Chúng tôi sẽ không bao giờ hỏi.
- **Hãy sao lưu seed** ở nơi an toàn. Mất seed là mất coin vĩnh viễn, không ai khôi phục được.
- Xóa dữ liệu trình duyệt có thể làm mất ví nếu bạn chưa sao lưu.
- Không bật RPC ra Internet nếu không có mật khẩu mạnh và danh sách IP cho phép (`--rpc-allow`).
- Nhớ làm mới coin trước khi hết hạn (xem phần Đặc điểm chính).

---

## Cấu trúc kho

```
node.js                     Node đầy đủ: lõi chain, RPC, host game, mạng P2P (một file)
BCM_Gateway_3_6_fix.html    Ví và cổng web
bcm-gateway.html            Trang vào nhanh
LICENSE                     Giấy phép MIT
```

`node.js` được sinh tự động từ nhiều file nguồn bằng một công cụ đóng gói. Hằng số đồng thuận nằm ở đầu file (đối tượng `P`): **sửa chúng sẽ chia đôi mạng**.

---

## Kiểm toán

Mã nguồn công khai đã được **kiểm toán độc lập bởi bên thứ ba** để bảo đảm các tuyên bố trong sách trắng phù hợp với thực tế. Kiểm toán không loại trừ hoàn toàn rủi ro: hãy tự đọc mã và tự đánh giá.

---

## Đóng góp và báo lỗi

- Lỗi thường, đề xuất: mở **Issues** trên GitHub.
- **Lỗ hổng bảo mật:** đừng đăng công khai. Dùng tab **Security → Report a vulnerability** của kho này để báo riêng cho đội phát triển.
- Pull request được hoan nghênh. Hãy chạy `node node.js test` trước khi gửi.

## Giấy phép

[MIT](LICENSE)

## Tuyên bố miễn trừ

BCM là phần mềm thử nghiệm, cung cấp "nguyên trạng", không bảo hành. Tiền điện tử có rủi ro mất toàn bộ giá trị. Đây không phải lời khuyên đầu tư. Bạn tự chịu trách nhiệm khi sử dụng.

---

## English summary

**BCM** is an open-source, CPU-minable cryptocurrency (memory-hard scrypt PoW) with a hard cap of 21,000,000 coins, 120-second target block time, per-block LWMA difficulty adjustment, UTXO expiry (1 year + 1 week grace, expired coins return to the unmined pool), mandatory fee burning, long-term coin locks, HTLCs, on-chain name registry and an on-chain chat room.

```bash
git clone https://github.com/linekoolcontact-bot/bcm.git
cd bcm
node node.js run --mine --address "YOUR_55_DIGIT_ADDRESS"
```

Requires Node.js 20+. The genesis block pre-allocates 1,000,000 coins (about 4.76% of supply). See the table above. Licensed under MIT. Experimental software, use at your own risk.
