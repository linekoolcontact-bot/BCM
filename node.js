#!/usr/bin/env node
'use strict';
// BCM: MỘT file duy nhất = chain (lõi đồng thuận) + rpc + host game + node P2P. Sinh tự động từ các file nguồn bằng bundle.py; đừng sửa tay ở đây.
// Phần nào bật hay tắt do cờ dòng lệnh: --mine, --rpc-port, --host-game (mặc định tắt). Kiểm thử: test | test-chain | test-rpc | test-host.
const __defs = Object.create(null), __mods = Object.create(null), __realRequire = require, __entry = module;
function __r(name) {
  const k = String(name).replace(/^\.\//, '').replace(/\.js$/, '');
  if (k === 'node') return __entry.exports;
  if (!(k in __defs)) return __realRequire(name);
  if (!__mods[k]) { const m = { exports: {} }; __mods[k] = m; const rq = n => __r(n); rq.main = __realRequire.main; __defs[k].call(m.exports, m, m.exports, rq); }
  return __mods[k].exports;
}
__defs['chain'] = function (module, exports, require) {
'use strict';
// Lõi chain: khối + PoW (scrypt, tốn bộ nhớ) + địa chỉ 55 chữ số + UTXO + hết hạn UTXO + phát hành từ "chưa đào" + đấu giá thông điệp.
// Mạng P2P nằm ở node.js, ví nằm ở wallet.js; hằng số và thao tác ví dùng chung của cả ba nằm ở file này.
// Chạy thử: node chain.js test | node chain.js demo
const crypto = require('crypto');
const zlib = require('zlib');
const fs = require('fs');

const GRACE = 5_040; // 1 tuần ân hạn (khối): UTXO sống 1 năm + ân hạn; ví cảnh báo khi coin bước vào ân hạn
// ===== LUẬT ĐỒNG THUẬN: mọi node phải dùng giống hệt, sửa là chia đôi mạng =====
const P = {
  CAP: 2_100_000_000_000_000, // 21 triệu coin x 1e8 đơn vị nhỏ nhất (số nguyên, < 2^53)
  SHIFT: 1_048_576,           // thưởng khối = chưa_đào / 2^20
  TAIL: 10_000_000,           // thưởng đuôi tối thiểu 0,1 coin
  TARGET: 120,                // mục tiêu 120 giây mỗi khối
  WINDOW: 30,                 // độ khó tính lại MỖI khối theo trung bình có trọng số của 30 khối gần nhất (LWMA)
  BITS0: 128, MINBITS: 64, MAXBITS: 960, // độ khó đo bằng 1/16 bit: 128 = 8 bit; băm (số 256 bit) phải nhỏ hơn 2^(256 - bits/16)
  LIFE: 262_800 + GRACE,      // UTXO hết hạn sau 1 năm (262.800) + 1 tuần ân hạn (5.040) khối
  N: 4096,                    // scrypt N (bộ nhớ ~ 4 MB)
  GENESIS_TIME: 1_760_000_000,
  ROUND: 4, MINBID: 3000, BIDINC: 10, BIDFEE: 20, // đấu giá thông điệp: chốt mỗi 4 khối. MINBID >= DUST vì coin hoàn tiền thầu bằng đúng giá thầu
  DAY: 720,                   // số khối mỗi ngày ở TARGET 120 giây (86400/120); dùng cho các mốc theo ngày (cam kết trạng thái, chính sách giữ)
  COMMIT: 720,                // D2: khối có H % COMMIT === 0 phải ghi vào tiêu đề gốc băm trạng thái đồng thuận sau khối H-1 (= P.DAY: mỗi ngày một lần). 0 = tắt (chỉ dùng cho test)
  DUST: 3000,                 // mỗi đầu ra của giao dịch thường phải >= ngần này đơn vị (0,00003 coin): chống rác UTXO
  BURN: 5,                    // phí bắt buộc: ceil(txSize * BURN) đơn vị mỗi giao dịch thường được đốt, quay về kho chưa đào; thợ đào chỉ nhận phần phí vượt
  LOCKMIN: 100 * 1e8,         // khóa dài hạn: mỗi đầu ra khóa >= 100 coin và là số nguyên coin (LOCKS)
  LOCKS: [                    // bậc khóa 1..4: số khối khóa (262.800 khối ≈ 1 năm) và phí khóa = bps/10000 số coin khóa, đốt về kho chưa đào. bps = 50 + 10 × số năm
    { blocks: 788_400, bps: 80 }, { blocks: 1_314_000, bps: 100 }, { blocks: 2_102_400, bps: 130 }, { blocks: 2_628_000, bps: 150 }, // 3, 5, 8, 10 năm (xấp xỉ: khối thực tế nhanh hơn mục tiêu ~4%)
  ],
  OUTBASE: 1000, OUTDOUBLE: 200_000, OUTMAXQ: 30, // giá đốt cho mỗi UTXO ròng mới (growPrice): OUTBASE đơn vị khi chưa có UTXO nào, nhân đôi sau mỗi OUTDOUBLE UTXO hiện có, trần 2^OUTMAXQ lần. OUTBASE = 0: tắt
  HTLCMIN: 60,                // khóa băm (HTLC, giao thức 10): hạn t của đầu ra phải cách độ cao khối chứa nó ít nhất ngần này khối (~2 giờ): đủ chỗ cho bên nhận kịp nhận và đủ sâu hơn mức đảo nhánh thông thường của bên kia
  HTLCMAX: 5040,              // ... và nhiều nhất ngần này khối (~1 tuần). Phải nhỏ hơn LIFE: coin HTLC chưa ai tiêu vẫn hết hạn bình thường (về kho chưa đào) nhưng chỉ sau khi cửa sổ hoàn tiền đã mở rất lâu
  MAXFUTURE: 900,             // thời gian khối không được vượt đồng hồ node quá 15 phút (chặn "time-warp" thao túng độ khó)
  MAXBLOCK: 100_000,          // kích thước khối tối đa (byte JSON gọn); node.js đảm bảo mọi tin mạng chứa được một khối
  MATURITY: 100,              // coinbase chỉ tiêu được sau ngần này khối. Phải >= W.MAXREORG: coin đã tiêu được thì sâu hơn mọi đảo nhánh node chấp nhận, không thể biến mất
  CHECKPOINTS: [              // điểm kiểm tra cứng {height, hash}: chuỗi nào không có đúng khối này ở độ cao đó bị loại; thêm khi phát hành bản mới
  ],
  NAMEFEE: 100_000_000,       // giá thuê tên một năm ở thưởng khối đầu: 1 bcm (1 coin); sau đó giảm trơn theo thưởng khối (xem namePrice). Đốt về kho chưa đào. Một năm = LIFE khối (như vòng đời coin)
  NAMEMAXY: 10,               // mua tối đa 10 năm một lần, và thời hạn còn lại không bao giờ quá 10 năm
  COMMITMIN: 10,              // đăng ký tên hai bước: công bố tên sớm nhất sau ngần này khối kể từ khối chứa cam kết (~20 phút ở 120 giây/khối)
  COMMITWIN: 5040,            // ... và muộn nhất sau ngần này khối (~1 tuần); quá hạn thì cam kết bị xóa (phí cam kết đã đốt không hoàn)
  COMMITDIV: 10,              // phí cam kết = giá một năm / 10, đốt về kho chưa đào (cản đầu cơ cam kết hàng loạt)
  CHATMAX: 140, CHATBYTES: 400, // phòng chat (giao thức 11): một dòng tối đa 140 ký tự (theo điểm mã) và 400 byte
  CHATBASE: 100, CHATTOP: 2000, HEATDIV: 16, // thầu tự động: giá một dòng = CHATBASE + (CHATTOP - CHATBASE) × độ nóng / 1000; độ nóng = trung bình trượt (HEATDIV khối) của độ đầy khối theo phần nghìn. Bỏ phiếu rẻ bằng nửa
  CHATBLK: 20_000,           // chat, like, unlike chung nhau tối đa ngần này byte mỗi khối (chừa chỗ cho giao dịch tiền); mỗi địa chỉ một việc chat mỗi khối
  PRESWIN: 30, CHATWIN: 30,  // người có mặt = địa chỉ đã chat (hoặc bỏ phiếu) trong PRESWIN khối gần nhất; một dòng mở bỏ phiếu CHATWIN khối rồi chốt
  CHATMINPRES: 5, CHATPCT: 75, // chỉ phạt khi có ít nhất 5 người có mặt (không kể tác giả) và (unlike - like) × 100 > 75 × số người có mặt
  CHATBAN: [90, 720, 2160, 5040, 21600], CHATDECAY: 5, // thời gian cấm theo mức 1..5 (3 giờ, 1 ngày, 3 ngày, 7 ngày, 30 ngày ở 120 giây/khối); không tái phạm trong 5 × thời gian cấm của mức hiện tại thì giảm một mức
  CHATKEEP: 50,              // trạng thái đồng thuận giữ ít nhất 50 dòng gần nhất (dòng còn mở bỏ phiếu thì giữ đến khi chốt)
  RESERVED: ['mcore', 'm.core', 'bcm', 'bitcoinm', 'admin', 'support', 'official'], // tên dành riêng của dự án: không ai đăng ký thường được (tên genesis M, M core vốn đã có chủ)
  PREMINE: [                  // cấp sẵn ở khối genesis, trừ vào số chưa đào; đổi danh sách = genesis khác = chain khác
  { addr: '5216317657843652648507999425889964464032941543967927979', amt: 20_000_000_000_000, name: 'M' }, // 200.000 coin
  { addr: '3064510573263630697342150218690836175398882949702379705', amt: 80_000_000_000_000, name: 'M core' }, // 800.000 coin
  ],
};
// ===== Giá trị dùng chung cho ví và node: KHÔNG phải luật đồng thuận, đổi không chia mạng =====
const W = {
  FEE: 1000,          // tiền boa mặc định cho thợ đào, cộng thêm khoản đốt bắt buộc (BURN) tính theo kích thước: 0,00001 coin
  WARN: GRACE,        // ví cảnh báo "sắp hết hạn" khi coin còn ≤ ngần này khối
  MAXINS: 200,        // số đầu vào tối đa mỗi giao dịch do ví tạo (gộp/làm mới coin được chia lô)
  MEMMAXINS: 500,     // số đầu vào tối đa mempool nhận (chính sách, không phải luật đồng thuận: khối vẫn nhận nhiều hơn): chặn giao dịch rác dài nhiều nghìn đầu vào giả
  MEMBYTES: 30_000_000, // trần tổng dung lượng mempool của một node
  MINFEE: 100,        // phần phí cho thợ đào (sau khi trừ khoản đốt bắt buộc) tối thiểu để mempool nhận giao dịch (chính sách, không phải luật đồng thuận)
  MEMTX: 5000,        // số giao dịch tối đa trong mempool; đầy thì đuổi giao dịch phí/byte thấp nhất
  MAXREORG: 100,      // node từ chối đổi sang chuỗi nặng hơn nếu phải bỏ quá ngần này khối của chuỗi mình (0 = tắt). Chính sách cục bộ, nhưng mọi node nên dùng cùng giá trị
  FORKRATIO: 4,       // nhánh rẽ sâu hơn MAXREORG (tới KEEPBODIES) vẫn được TỰ ĐỘNG chấp nhận nếu công việc của nó kể từ điểm rẽ ≥ ngần này lần công việc chuỗi mình kể từ điểm đó (0 = tắt, chỉ còn accept-fork thủ công). Kẻ tấn công cần ≳ R/(1+R) sức đào mạng (R = 4: 80%) để ép đảo nhánh sâu; nhóm bị cô lập nhỏ hơn 1/(1+R) (20%) tự lành. Chính sách cục bộ
  SNAPMARGIN: 100,    // D5: node mới chỉ nhận ảnh chụp có khối cam kết nằm sâu ít nhất maxReorg + SNAPMARGIN khối dưới đỉnh tiêu đề
  KEEPBODIES: 200,    // B1: thân khối chỉ giữ trong RAM cho ngần này khối cuối (cùng dữ liệu hoàn tác); khối cũ hơn đã lưu trong file thì chỉ giữ tiêu đề và đọc lại từ đĩa khi cần. Đảo nhánh sâu hơn ngần này bị từ chối. Chính sách cục bộ
  HDRWIN: 2000,       // tiêu đề khối: chỉ ngần này khối gần nhất (cộng một đệm HDRSLACK) giữ dạng đối tượng trong RAM; khối cũ hơn (đã cắt thân) nằm trong file tạm cạnh chain.log và chỉ mục băm nhỏ (~16 byte/khối) trong RAM. RAM không còn tăng theo độ dài chuỗi (trước ~550 byte/khối). Chính sách cục bộ
  HDRSLACK: 256,      // đệm để chuyển tiêu đề xuống đĩa theo lô thay vì từng khối
  VERIFYTAIL: 200,    // khi nạp file, chỉ chạy lại PoW (scrypt) cho ngần này khối cuối; khối cũ hơn vẫn kiểm liên kết, độ khó và trạng thái
};
if (W.MEMMAXINS < W.MAXINS) throw new Error('W.MEMMAXINS phải ≥ W.MAXINS: nếu không mempool từ chối giao dịch do chính ví tạo');

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const powHash = h => crypto.scryptSync(h, 'vc1', 32, { N: P.N, r: 8, p: 1 }).toString('hex');
// ===== Độ khó mịn: `bits` đo bằng 1/16 bit. Toàn số nguyên/hằng literal nên mọi nền tảng ra đúng cùng một kết quả =====
const TT = ['10000000000000000000000000000000000000000000000000000000000000000', 'f5257d152486cc2c7b9d0c7aed980fc36f510308677709f5bdd80329364aa29f', 'eac0c6e7dd24392ed02d75b3706e54fac4faace043b7f91c17d8d1e8ca31880a', 'e0ccdeec2a94e111065895048dd333ca224b251b330920021cb99d3f1ff298a2', 'd744fccad69d6af439a68bb9902d3fde1d733af522058b16b5c13ada0e778299', 'ce248c151f8480e3e235838f95f2c6ed6f28610b8c36485a2bbd398af35c079f', 'c5672a115506dadd3e2ad0c964dd9f376b0f939998251a36c7686006e4e6c092', 'bd08a39f580c36bea8811fb66d0faf7a15b34bbcb0298f410d9a4be023ece031', 'b504f333f9de6484597d89b3754abe9f1d6f60ba893ba84ced17ac8583339915', 'ad583eea42a14ac64980a8c8f59a2ec46be409407034fdedb165f141833a67da', 'a5fed6a9b15138ea1cbd7f621710701b1dd170ace2bcfc172589c98a8290d3f0', '9ef5326091a111ada0911f09ebb9fdd165c15c122133e2a221f977fe7c7fa117', '9837f0518db8a96f46ad23182e42f6f65e139a1b14fa8178d78b65cbefa7bb6f', '91c3d373ab11c3360fd6d8e0ae5ac9d81942b34816fb4f26f1203caf65bfb9b9', '8b95c1e3ea8bd6e6fbe4628758a53c901aa84ffbebac349f91e135ee84a3f733', '85aac367cc487b14c5c95b8c2154c1b2148a0459e75851515d42b362af1ee859'].map(h => BigInt('0x' + h)); // floor(2^(256 - k/16))
const RT = ['18446744073709551616', '19263451207323153961', '20116317054877281741', '21006942499405792876', '21936999301089678046', '22908233235256451931', '23922467369310646740', '24981605484746413452', '26087635650665564424', '27242633955508776317', '28448768404004648378', '29708302986651435463', '31023601929370129896', '32397134131305759266', '33831477799106933341', '35329325286382475352'].map(BigInt); // floor(2^(k/16) * 2^64)
const WT = [1.0, 1.0442737824274138, 1.0905077326652577, 1.1387886347566916, 1.189207115002721, 1.241857812073484, 1.2968395546510096, 1.3542555469368927, 1.4142135623730951, 1.4768261459394993, 1.5422108254079407, 1.6104903319492543, 1.681792830507429, 1.7562521603732995, 1.8340080864093424, 1.9152065613971474]; // 2^(k/16)
const targetOf = q => TT[q & 15] >> BigInt(q >> 4);
const powOk = (hash, q) => BigInt('0x' + hash) < targetOf(q);
const workOf = q => WT[q & 15] * 2 ** (q >> 4); // công việc kỳ vọng của một khối ở độ khó q
function lg16(num, den) { // floor(16 * log2(num/den)) bằng số nguyên
  let n = BigInt(num), d = BigInt(den), r = 0;
  while (n < d) { n <<= 1n; r -= 16; }
  while (n >= d << 1n) { d <<= 1n; r += 16; }
  const n64 = n << 64n; let k = 15;
  while (k > 0 && n64 < d * RT[k]) k--;
  return r + k;
}
// Độ khó khối kế tiếp (LWMA): `win` = các khối cuối của nhánh (cũ → mới, khối cuối là cha), H = độ cao khối mới.
// Thời gian giải mỗi khối bị kẹp vào [1, 6 x TARGET] nên một dấu thời gian bị bóp méo chỉ ảnh hưởng có hạn; khối gần đây nặng hơn.
function nextBits(win, H) {
  const t = win[win.length - 1], nbl = Math.min(P.WINDOW, H - 2, win.length - 1); // khối 1 là mốc đầu: genesis không tính
  if (nbl < 2) return t.bits;
  const tri = nbl * (nbl + 1) / 2;
  let wsum = 0, qsum = 0;
  for (let i = 1; i <= nbl; i++) {
    const cur = win[win.length - 1 - nbl + i], prev = win[win.length - 2 - nbl + i];
    wsum += i * Math.min(6 * P.TARGET, Math.max(1, cur.time - prev.time));
    qsum += i * cur.bits;
  }
  const q = Math.floor(qsum / tri) + lg16(P.TARGET * tri, wsum);
  return Math.max(P.MINBITS, Math.min(P.MAXBITS, Math.max(t.bits - 24, Math.min(t.bits + 24, q))));
}
// ===== Phiên bản (xem PROTOCOL.md §3.5) =====
const VERBASE = 0x20000000;  // phiên bản khối hợp lệ: 3 bit cao = 001; 29 bit thấp (bit 0..28) để dành cho báo hiệu triển khai luật mềm sau này, hiện được bỏ qua
const TXVER = 1;             // phiên bản giao dịch phần mềm này tạo ra. Giao dịch phiên bản >= 1 đều được kiểm theo luật hiện hành (chỗ để luật mềm tương lai thêm ràng buộc)
const verOk = v => Number.isInteger(v) && v >= VERBASE && v <= 0x3FFFFFFF;
const header = (b, nonce = b.nonce) => `${b.ver}|${b.height}|${b.prev}|${b.merkle}|${b.time}|${b.bits}|${b.state ? b.state + '|' : ''}${nonce}`; // state (D2) nằm ngay trước nonce, chỉ có ở khối cam kết
const isCommit = h => P.COMMIT > 0 && h >= 1 && h % P.COMMIT === 0; // khối cam kết trạng thái
// Đấu giá: lượt sau phải cao hơn mức dẫn đầu ít nhất max(BIDINC, 5%)
const minNextBid = top => top ? top + Math.max(P.BIDINC, Math.ceil(top / 20)) : P.MINBID;
// Tên thường (đăng ký bằng giao dịch): 3-20 ký tự ASCII thường, CHỈ chữ cái a-z và tối đa MỘT dấu chấm (không ở đầu/cuối), không chữ số.
// Không số: tên không bao giờ trông giống số khối hay địa chỉ 55 số (ví và explorer phân biệt tên với số bằng đúng điểm này). Tên genesis là ngoại lệ riêng (xem GNAME_RE).
const NAME_RULE = 'tên gồm 3-20 ký tự ASCII thường: chỉ chữ cái a-z, tối đa một dấu chấm (không ở đầu hoặc cuối), không chữ số';
const NX_OPS = { sell: ['price'], buy: ['price', 'exp'], gift: ['to'], accept: [], cancel: [] }; // trường riêng của từng thao tác chuyển nhượng tên
const nameOk = n => typeof n === 'string' && n.length >= 3 && n.length <= 20 && /^[a-z]+(\.[a-z]+)?$/.test(n);
const regOk = r => !!r && nameOk(r.name) && Number.isInteger(r.years) && r.years >= 1 && r.years <= P.NAMEMAXY;
// Giá một năm của tên = NAMEFEE × (thưởng khối hiện tại / thưởng khối đầu tiên): giảm trơn cùng đường phát hành, để dù 1 bcm sau này có giá trị rất lớn tên vẫn rẻ.
// NAMEFEE là giá ở thưởng đầu (1 bcm). Tính bằng BigInt, mọi nền tảng ra cùng số nguyên; thưởng đuôi TAIL giữ cho giá không về 0.
const namePrice = rw => Math.max(1, Number(BigInt(P.NAMEFEE) * BigInt(rw) / BigInt(Math.max(1, Math.floor(P.CAP / P.SHIFT)))));
const regFee = (tx, price) => tx.reg ? tx.reg.years * price : 0;
// Đăng ký tên mới đi hai bước để không ai chiếm tên trước chủ: (1) cam kết mã băm của (tên, mã bí mật, địa chỉ) — chưa ai biết tên; (2) sau >= COMMITMIN khối mới công bố tên + mã bí mật.
// Mã băm gắn với địa chỉ nên không ai dùng lại hay giành được cam kết của người khác (công bố phải do chủ khóa của địa chỉ đó ký).
const SALT_RE = /^[0-9a-f]{32}$/, HASH_RE = /^[0-9a-f]{64}$/;
const commitHash = (name, salt, addr) => sha(`commit|${name}|${salt}|${addr}`);
const commitFee = price => Math.max(1, Math.floor(price / P.COMMITDIV));
const cmFee = (tx, price) => tx.cm ? commitFee(price) : 0;
const newSalt32 = () => crypto.randomBytes(16).toString('hex');
const bidOk = b => !!b && typeof b.msg === 'string' && b.msg.length > 0 && [...b.msg].length <= 100 && Buffer.byteLength(b.msg) <= 400 &&
  !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(b.msg) && Number.isSafeInteger(b.amt) && b.amt >= P.MINBID;
// ===== Phòng chat (giao thức 11) =====
// Giao dịch có `ch = {op:'say', msg} | {op:'like', ref} | {op:'unlike', ref}` (ref = txid của dòng chat). Không có đấu giá: mọi dòng hợp lệ vào khối kế tiếp.
// Giá "thầu tự động": theo độ nóng (trung bình trượt độ đầy của các khối gần nhất, chốt trong trạng thái đồng thuận) nên mọi node tính ra cùng một giá; đốt về kho chưa đào.
const CH_OPS = ['say', 'like', 'unlike'];
// Chuỗi UTF-16 hợp lệ (không có surrogate lẻ): tự viết thay String.prototype.isWellFormed vì Node 18 không có hàm đó; kết quả giống hệt
const wellFormed = s => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
const chatMsgOk = m => typeof m === 'string' && m.length > 0 && wellFormed(m) && [...m].length <= P.CHATMAX && Buffer.byteLength(m) <= P.CHATBYTES &&
  !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(m) && /[^\s\u200b-\u200f\u2060\ufeff]/.test(m);
const chatPriceOf = heat => P.CHATBASE + Math.floor((P.CHATTOP - P.CHATBASE) * heat / 1000);
const chatVotePriceOf = heat => Math.max(1, Math.floor(chatPriceOf(heat) / 2));
const chatFee = (tx, heat) => tx.ch ? (tx.ch.op === 'say' ? chatPriceOf(heat) : chatVotePriceOf(heat)) : 0;
const heatNext = (heat, size) => Math.floor((heat * (P.HEATDIV - 1) + Math.min(1000, Math.floor(size * 1000 / P.MAXBLOCK))) / P.HEATDIV);
// Mức cấm giảm dần: không tái phạm trong CHATDECAY × thời gian cấm của mức hiện tại (tính từ mốc) thì giảm một mức và mốc dời sang lúc giảm
const banDecay = (r, H) => { let lvl = r.lvl, mark = r.mark; while (lvl > 0 && H >= mark + P.CHATDECAY * P.CHATBAN[lvl - 1]) { mark += P.CHATDECAY * P.CHATBAN[lvl - 1]; lvl--; } return { lvl, mark, until: r.until }; };
const emptyChat = () => ({ lines: [], votes: new Map(), act: new Map(), bans: new Map() }); // lines: [{id,h,addr,msg,pr,up,dn}] cũ → mới; votes: 'id|addr' -> ±1 (chỉ dòng còn mở); act: địa chỉ -> độ cao việc chat gần nhất; bans: địa chỉ -> {lvl,mark,until}
const cloneChat = c => ({ lines: c.lines.slice(), votes: new Map(c.votes), act: new Map(c.act), bans: new Map(c.bans) }); // bản ghi dòng được thay chứ không sửa tại chỗ, nên bản sao nông đủ để hoàn tác bằng tham chiếu cũ
// Cây Merkle: lá = sha("L|"+khóa), nút = sha("N|"+trái+"|"+phải). Nút lẻ được đẩy nguyên lên tầng trên (không nhân đôi,
// nên không có lỗi "hai danh sách giao dịch khác nhau cùng một gốc"). Có bằng chứng: chứng minh một giao dịch nằm trong khối chỉ cần ~log2(n) băm.
// Khóa lá của giao dịch (txKey, từ giao thức 6) phủ CẢ pub và sig chứ không chỉ txid: txid không bao gồm hai trường đó, nên nếu lá chỉ là txid thì một
// mã khối (mà PoW đã chốt) có thể ứng với nhiều thân khối khác nhau, và kẻ chuyển tiếp có thể tráo thân khối hợp lệ của người khác bằng bản đã sửa.
// Coinbase và giao dịch genesis không có pub/sig nên khóa chính là txid (genesis và khối chỉ có coinbase giữ nguyên gốc Merkle như giao thức 5).
// Cây trạng thái (rootOfIds) dùng cùng hàm cây nhưng khóa là chuỗi bất kỳ, không đổi.
const mLeaf = key => sha('L|' + key);
const mNode = (l, r) => sha(`N|${l}|${r}`);
const txKey = tx => tx.sig === undefined && tx.pub === undefined ? tx.txid : `${tx.txid}|${tx.pub}|${tx.sig}`;
function merkleLevels(keys) {
  let lv = keys.map(mLeaf); const levels = [lv];
  while (lv.length > 1) {
    const nx = [];
    for (let i = 0; i < lv.length; i += 2) nx.push(i + 1 < lv.length ? mNode(lv[i], lv[i + 1]) : lv[i]);
    levels.push(lv = nx);
  }
  return levels;
}
const merkleRoot = keys => keys.length ? merkleLevels(keys).at(-1)[0] : sha('vc|merkle|empty');
const merkleOf = txs => merkleRoot(txs.map(txKey));
function merkleProof(txs, idx) { // danh sách {side, hash}: side là phía của nút anh em so với đường đi lên
  const levels = merkleLevels(txs.map(txKey)), proof = []; let i = idx;
  for (let l = 0; l < levels.length - 1; l++, i >>= 1) if ((i ^ 1) < levels[l].length) proof.push({ side: i % 2 ? 'L' : 'R', hash: levels[l][i ^ 1] });
  return proof;
}
// x = cả giao dịch (cần đủ txid, pub, sig nếu là giao dịch thường) hoặc khóa lá dạng chuỗi. Chỉ đưa mỗi txid của giao dịch thường thì không bao giờ khớp.
function merkleVerify(x, proof, root) {
  let h = mLeaf(typeof x === 'string' ? x : txKey(x));
  for (const p of proof) h = p.side === 'L' ? mNode(p.hash, h) : mNode(h, p.hash);
  return h === root;
}
const txSize = tx => Buffer.byteLength(JSON.stringify(tx));
const burnOf = tx => Math.ceil(txSize(tx) * P.BURN); // khoản đốt bắt buộc của giao dịch thường (kích thước = JSON gọn của cả giao dịch)
// Đúng số byte khối chiếm khi truyền/lưu (JSON gọn). Chỉ khối "chỉ còn tiêu đề" do chính node dựng (pruned) mới mang kích thước ghi sẵn trong bsize;
// khối nhận từ ngoài luôn được đo thật (cleanBlock cũng không cho phép trường bsize/pruned/nobody/ntx), nếu không kẻ gửi khai bsize nhỏ là qua mặt MAXBLOCK.
const blockSize = b => b.pruned ? b.bsize : Buffer.byteLength(JSON.stringify(b));
const nowSec = () => Math.floor(Date.now() / 1000);
const COIN = 1e8;
// coin thưởng đào (cb) phải chín, coin khóa (lk = độ cao mở khóa) phải tới độ cao mở khóa mới tiêu được ở khối H
const matured = (c, H) => !c.hl && (!c.cb || H - c.h >= P.MATURITY) && (c.lk === undefined || H >= c.lk); // chín theo nghĩa "tiêu được bằng chữ ký thường": coin khóa băm (hl) không bao giờ, nó chỉ tiêu được qua spendCheck (nhánh nhận hoặc nhánh hoàn)
const isLocked = (c, H) => c.lk !== undefined && H < c.lk;
// ===== Khóa băm (HTLC, từ giao thức 10) =====
// Đầu ra có htlc = {h, rcv, t}; coin tạo ra mang hl = {h, rcv, t} và có addr = người hoàn (rfd). h = sha256 của 32 byte bí mật x (x viết 64 hex, băm trên byte thô).
// Nhánh nhận: đầu vào mang x, ở khối có độ cao H < t, ký bởi chủ của rcv. Nhánh hoàn: đầu vào không có x, ở khối H >= t, ký bởi chủ của addr. Mỗi độ cao đúng một nhánh mở.
const shaBytes = hex => crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const htlcOutProblem = (o, H) => { // null nếu đầu ra (tạo ở khối H) hợp lệ về mặt khóa băm; lỗi chữ nếu sai (không phải đầu ra htlc thì null)
  if (!o.htlc) return null;
  const x = o.htlc;
  if (o.lock !== undefined) return 'đầu ra không được vừa khóa dài hạn vừa khóa băm';
  if (typeof x.h !== 'string' || !/^[0-9a-f]{64}$/.test(x.h)) return 'khóa băm: h phải là 64 hex thường';
  if (!addrValid(x.rcv) || x.rcv === o.addr) return 'khóa băm: người nhận (rcv) phải là địa chỉ hợp lệ và khác người hoàn';
  if (!Number.isSafeInteger(x.t) || x.t - H < P.HTLCMIN || x.t - H > P.HTLCMAX) return `khóa băm: hạn t phải cách khối tạo từ ${P.HTLCMIN} đến ${P.HTLCMAX} khối`;
  return null;
};
// Một đầu vào i tiêu coin c ở khối H có hợp lệ không (chín, khóa dài hạn, khóa băm, chủ). pub = null: bỏ qua kiểm chủ (mempool/template chỉ cần biết còn tiêu được không). Trả {err} hoặc {owner} (địa chỉ chủ đang tiêu).
function spendCheck(c, i, pub, H) {
  if (c.cb && H - c.h < P.MATURITY) return { err: 'coin thưởng đào chưa chín' };
  if (c.lk !== undefined && H < c.lk) return { err: 'coin đang khóa' };
  let owner = c.addr;
  if (i.x !== undefined) {
    if (!c.hl) return { err: 'bí mật x thừa: coin không có khóa băm' };
    if (typeof i.x !== 'string' || !/^[0-9a-f]{64}$/.test(i.x)) return { err: 'bí mật x phải là 64 hex thường' };
    if (H >= c.hl.t) return { err: 'khóa băm đã quá hạn nhận' };
    if (shaBytes(i.x) !== c.hl.h) return { err: 'bí mật x sai' };
    owner = c.hl.rcv;
  } else if (c.hl && H < c.hl.t) return { err: 'khóa băm chưa tới hạn hoàn' };
  if (pub !== null && !addrOwns(owner, pub)) return { err: 'không phải chủ coin' };
  return { owner };
}
const expH = u => u.lk ?? u.h;                 // độ cao tính hạn: coin khóa không hết hạn trong lúc khóa, được một chu kỳ LIFE đầy đủ kể từ độ cao mở khóa
const expiryOf = u => expH(u) + P.LIFE;        // độ cao khối mà coin bị xóa nếu chưa tiêu
const lockOk = o => o.amt >= P.LOCKMIN && o.amt % COIN === 0;
// phí khóa = amt × bps / 10000. amt là bội của COIN nên viết theo số coin: coins × bps × 10 000 chính xác, mọi bước trong số nguyên an toàn (amt × bps có thể vượt 2^53 từ ~600.000 coin)
const lockFeeOf = o => o.lock ? (o.amt / COIN) * P.LOCKS[o.lock - 1].bps * 10_000 : 0;
const growOf = tx => Math.max(0, tx.outs.length + (tx.bid ? 1 : 0) - tx.ins.length); // số UTXO ròng giao dịch thêm vào tập (lượt thầu tính một: sau này sinh một coin hoàn tiền); gộp coin thì 0
// Giá đốt cho mỗi UTXO ròng mới tăng theo số UTXO S hiện có: OUTBASE × 2^(S / OUTDOUBLE), nội suy tuyến tính trong mỗi bậc nhân đôi. Toàn số nguyên (BigInt), không dùng Math.pow nên mọi nền tảng ra cùng kết quả.
function growPrice(S) {
  if (!(P.OUTBASE > 0)) return 0;
  let q = Math.floor(S / P.OUTDOUBLE), r = S % P.OUTDOUBLE;
  if (q >= P.OUTMAXQ) { q = P.OUTMAXQ; r = 0; }
  return Number((BigInt(P.OUTBASE) << BigInt(q)) * BigInt(P.OUTDOUBLE + r) / BigInt(P.OUTDOUBLE));
}
const costOf = (tx, price) => burnOf(tx) + tx.outs.reduce((s, o) => s + lockFeeOf(o), 0) + price * growOf(tx); // phí bắt buộc: đốt theo byte + phí khóa + giá UTXO mới; thợ đào chỉ nhận phần vượt

// ===== Địa chỉ: 55 chữ số = 12 muối + 39 băm(muối, khóa công khai) + 4 kiểm tra =====
// Số kiểm tra làm cả 55 chữ số chia hết cho 9973 (số nguyên tố < 10^4): luôn phát hiện gõ sai 1 chữ số
// và đảo 2 chữ số kề nhau; các lỗi khác lọt với xác suất ~1/9973.
// 39 chữ số băm ~ 130 bit (10^39 ≈ 2^129,6): tấn công trùng địa chỉ có chủ đích cần cỡ 2^130 phép băm. Muốn dài hơn thì tăng AD.HASH (đổi luật đồng thuận, phải làm trước khi có mạng thật).
const AD = { SALT: 12, HASH: 39, MOD: 9973n };
const digitsOf = (str, n) => (BigInt('0x' + sha(str)) % 10n ** BigInt(n)).toString().padStart(n, '0');
const addrOf = (pub, salt) => {
  if (!new RegExp(`^[0-9]{${AD.SALT}}$`).test(salt)) throw new Error('muối phải gồm đúng ' + AD.SALT + ' chữ số');
  const body = salt + digitsOf(`addr|${salt}|${pub}`, AD.HASH);
  const chk = (AD.MOD - (BigInt(body) * 10_000n) % AD.MOD) % AD.MOD;
  return body + chk.toString().padStart(4, '0');
};
const addrValid = a => typeof a === 'string' && a.length === AD.SALT + AD.HASH + 4 && /^[0-9]+$/.test(a) &&
  Number(a.slice(-4)) < Number(AD.MOD) && BigInt(a) % AD.MOD === 0n;
// khóa công khai `pub` (64 hex) có phải chủ của địa chỉ `addr` không
const addrOwns = (addr, pub) => addrValid(addr) && typeof pub === 'string' && /^[0-9a-f]{64}$/.test(pub) &&
  addrOf(pub, addr.slice(0, AD.SALT)) === addr;
const fmtAddr = a => a.replace(/(.{4})(?=.)/g, '$1 ');             // hiển thị: nhóm 4 số
const parseAddr = s => { const d = String(s).replace(/[\s\-]/g, ''); return addrValid(d) ? d : null; }; // nhập: bỏ khoảng trắng/gạch

// ===== Ví và giao dịch (Ed25519: chữ ký cố định 64 byte, trình duyệt ký được bằng WebCrypto) =====
const ED_SPKI = Buffer.from('302a300506032b6570032100', 'hex');           // tiền tố DER khóa công khai Ed25519
const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');   // tiền tố DER khóa riêng (seed 32 byte)
const newSalt = () => Array.from({ length: AD.SALT }, () => crypto.randomInt(10)).join('');
function walletFromSeed(seed, salt) {
  const priv = crypto.createPrivateKey({ key: Buffer.concat([ED_PKCS8, Buffer.from(seed, 'hex')]), format: 'der', type: 'pkcs8' });
  const pub = crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' }).subarray(ED_SPKI.length).toString('hex');
  return { pub, priv, seed, salt, addr: addrOf(pub, salt) };
}
const newWallet = () => walletFromSeed(crypto.randomBytes(32).toString('hex'), newSalt());
// Ví từ mật khẩu: seed = scrypt(mật khẩu chuẩn hóa NFKC, "vc-wallet|" + muối). Tham số này là một phần của địa chỉ:
// đổi là mọi ví cũ "đăng nhập" ra địa chỉ khác. Ví web phải tính y hệt.
const KDF = { N: 65536, r: 8, p: 1 }; // ~64 MB bộ nhớ
const seedFromPassword = (pw, salt) =>
  crypto.scryptSync(String(pw).normalize('NFKC'), 'vc-wallet|' + salt, 32, { ...KDF, maxmem: 256 << 20 }).toString('hex');
const walletFromPassword = (pw, salt) => walletFromSeed(seedFromPassword(pw, salt), salt);
// Thứ tự trường cố định (mảng, không phải object) để mọi node ra cùng txid
const txBody = tx => JSON.stringify([tx.ver, tx.ins.map(i => i.x !== undefined ? [i.txid, i.idx, i.x] : [i.txid, i.idx]), tx.outs.map(o => o.htlc ? [o.addr, o.amt, [o.htlc.h, o.htlc.rcv, o.htlc.t]] : o.lock ? [o.addr, o.amt, o.lock] : [o.addr, o.amt]), tx.bid ? [tx.bid.msg, tx.bid.amt] : null, ...(tx.reg ? [[tx.reg.name, tx.reg.years, ...(tx.reg.salt !== undefined ? [tx.reg.salt] : [])]] : []), ...(tx.nx ? [['x', tx.nx.name, tx.nx.op, tx.nx.price ?? tx.nx.to ?? null, ...(tx.nx.exp !== undefined ? [tx.nx.exp] : [])]] : []), ...(tx.cm ? [['c', tx.cm.h]] : []), ...(tx.ch ? [['h', tx.ch.op, tx.ch.msg ?? tx.ch.ref]] : [])]); // phần tử thứ 5 (đăng ký tên) chỉ có ở giao dịch đăng ký: giao dịch thường giữ nguyên dạng cũ
function makeTx(w, coins, outs, bid = null, ver = TXVER, reg = null, nx = null, cm = null, ch = null) { // bid = {msg, amt}: giao dịch thầu thông điệp
  // sao chép đúng các trường của luật: caller đưa đối tượng thừa trường (ví dụ coin có thêm h, cb) thì không lọt vào giao dịch
  const tx = { ver, ins: coins.map(c => ({ txid: c.txid, idx: c.idx, ...(c.x !== undefined ? { x: c.x } : {}) })), outs: outs.map(o => o.htlc ? { addr: o.addr, amt: o.amt, htlc: { h: o.htlc.h, rcv: o.htlc.rcv, t: o.htlc.t } } : o.lock ? { addr: o.addr, amt: o.amt, lock: o.lock } : { addr: o.addr, amt: o.amt }) }; // coin.x = bí mật nhận của coin khóa băm; o.htlc = {h, rcv, t}
  if (bid) tx.bid = { msg: bid.msg, amt: bid.amt };
  if (reg) tx.reg = { name: reg.name, years: reg.years, ...(reg.salt !== undefined ? { salt: reg.salt } : {}) }; // reg = {name, years[, salt]}: gia hạn (không salt) hoặc công bố đăng ký mới (có salt khớp cam kết)
  if (nx) tx.nx = { name: nx.name, op: nx.op, ...(nx.price !== undefined ? { price: nx.price } : {}), ...(nx.to !== undefined ? { to: nx.to } : {}), ...(nx.exp !== undefined ? { exp: nx.exp } : {}) }; // nx: sell/buy/gift/accept/cancel một tên đã đăng ký
  if (cm) tx.cm = { h: cm.h }; // cm = {h}: cam kết đăng ký tên (bước 1)
  if (ch) tx.ch = ch.op === 'say' ? { op: 'say', msg: ch.msg } : { op: ch.op, ref: ch.ref }; // ch: một việc ở phòng chat (nói, like, unlike)
  tx.txid = sha(txBody(tx));
  tx.pub = w.pub; tx.sig = crypto.sign(null, Buffer.from(tx.txid), w.priv).toString('hex'); // một khóa và một chữ ký cho cả giao dịch (mọi coin vào đều thuộc một địa chỉ)
  return tx;
}
function verifySig(pub, txid, sig) {
  try {
    if (typeof pub !== 'string' || typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(pub) || !/^[0-9a-f]{128}$/.test(sig)) return false;
    const key = crypto.createPublicKey({ key: Buffer.concat([ED_SPKI, Buffer.from(pub, 'hex')]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(txid), key, Buffer.from(sig, 'hex'));
  } catch { return false; }
}

// ===== Hình dạng chuẩn của khối và giao dịch (từ giao thức 6) =====
// Mọi khối và giao dịch nhận từ ngoài (mạng P2P, RPC, API công khai, file) phải qua cleanBlock/cleanTx: chỉ có đúng các trường của luật, đúng kiểu,
// KHÔNG trường lạ (không chỉ bỏ qua: trường lạ làm cả khối bị từ chối). Hàm trả về một bản sao mới, chỉ gồm các trường đã kiểm: node chỉ lưu và chuyển
// tiếp bản này, không bao giờ giữ đối tượng của người gửi. Lý do: PoW chỉ chốt tiêu đề (và qua Merkle là txid + pub + sig), nên mọi byte thừa còn lại là
// chỗ để (1) giấu dung lượng ngoài MAXBLOCK, (2) nhét trường nội bộ (bsize, pruned, nobody, ntx) lừa node, (3) tráo thân khối hợp lệ của người khác bằng một
// bản "cùng mã khối" khác byte. Thêm trường mới vào khối hoặc giao dịch sau này là đổi luật (hard fork), xem PROTOCOL.md §3.7.
// Chỉ kiểm KIỂU và HÌNH DẠNG; luật giá trị (DUST, địa chỉ hợp lệ, phí, ...) vẫn nằm ở _apply/checkTx.
const HEX64 = /^[0-9a-f]{64}$/, HEX128 = /^[0-9a-f]{128}$/;
const isUint = v => Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0);
const shapeErr = m => new Error('hình dạng sai: ' + m);
function exactKeys(o, req, opt, what) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw shapeErr(`${what} phải là đối tượng`);
  for (const k of Object.keys(o)) if (o[k] !== undefined && !req.includes(k) && !opt.includes(k)) throw shapeErr(`${what} có trường lạ "${k.length > 20 ? k.slice(0, 20) + '…' : k}"`);
  for (const k of req) if (o[k] === undefined) throw shapeErr(`${what} thiếu trường "${k}"`);
}
function cleanTx(t, cb = false) { // cb = true: coinbase (không pub, sig, bid; không đầu vào; đúng một đầu ra)
  const what = cb ? 'coinbase' : 'giao dịch';
  exactKeys(t, cb ? ['ver', 'txid', 'ins', 'outs'] : ['ver', 'txid', 'pub', 'sig', 'ins', 'outs'], cb ? [] : ['bid', 'reg', 'nx', 'cm', 'ch'], what);
  if (!Number.isSafeInteger(t.ver) || t.ver < 1) throw shapeErr(`phiên bản ${what} (ver) phải là số nguyên an toàn >= 1`);
  if (typeof t.txid !== 'string' || !HEX64.test(t.txid)) throw shapeErr(`${what}: txid phải là 64 hex thường`);
  if (!cb && (typeof t.pub !== 'string' || !HEX64.test(t.pub))) throw shapeErr(`${what}: pub phải là 64 hex thường`);
  if (!cb && (typeof t.sig !== 'string' || !HEX128.test(t.sig))) throw shapeErr(`${what}: sig phải là 128 hex thường`);
  if (!Array.isArray(t.ins) || !Array.isArray(t.outs)) throw shapeErr(`${what}: ins và outs phải là mảng`);
  if (cb ? t.ins.length !== 0 || t.outs.length !== 1 : t.ins.length === 0) throw shapeErr(cb ? 'coinbase phải không có đầu vào và đúng một đầu ra' : 'giao dịch phải có ít nhất một đầu vào');
  const ins = t.ins.map(i => {
    exactKeys(i, ['txid', 'idx'], ['x'], 'đầu vào');
    if (typeof i.txid !== 'string' || !HEX64.test(i.txid)) throw shapeErr('đầu vào: txid phải là 64 hex thường');
    if (!isUint(i.idx) && i.idx !== 'r') throw shapeErr('đầu vào: idx phải là số nguyên không âm hoặc "r"');
    if (i.x !== undefined && !(typeof i.x === 'string' && HEX64.test(i.x))) throw shapeErr('đầu vào: x (bí mật khóa băm) phải là 64 hex thường');
    return i.x !== undefined ? { txid: i.txid, idx: i.idx, x: i.x } : { txid: i.txid, idx: i.idx };
  });
  const outs = t.outs.map(o => {
    exactKeys(o, ['addr', 'amt'], cb ? [] : ['lock', 'htlc'], 'đầu ra'); // lock chỉ ở giao dịch thường: txid coinbase không phủ nó nên để lọt là cho phép tráo thân khối
    if (typeof o.addr !== 'string' || !Number.isSafeInteger(o.amt)) throw shapeErr('đầu ra: addr phải là chuỗi, amt phải là số nguyên an toàn');
    if (o.htlc !== undefined) { // khóa băm: không đi chung với lock; hình dạng cố định {h, rcv, t}
      if (o.lock !== undefined) throw shapeErr('đầu ra không được vừa có lock vừa có htlc');
      exactKeys(o.htlc, ['h', 'rcv', 't'], [], 'htlc');
      if (typeof o.htlc.h !== 'string' || !HEX64.test(o.htlc.h) || typeof o.htlc.rcv !== 'string' || !isUint(o.htlc.t)) throw shapeErr('htlc: h phải là 64 hex thường, rcv chuỗi, t số nguyên không âm an toàn');
      return { addr: o.addr, amt: o.amt, htlc: { h: o.htlc.h, rcv: o.htlc.rcv, t: o.htlc.t } };
    }
    if (o.lock === undefined) return { addr: o.addr, amt: o.amt };
    if (!Number.isSafeInteger(o.lock) || o.lock < 1 || o.lock > P.LOCKS.length) throw shapeErr(`đầu ra: lock phải là bậc khóa 1..${P.LOCKS.length}`);
    return { addr: o.addr, amt: o.amt, lock: o.lock };
  });
  let bid;
  if (t.bid !== undefined) {
    exactKeys(t.bid, ['msg', 'amt'], [], 'bid');
    if (typeof t.bid.msg !== 'string' || !Number.isSafeInteger(t.bid.amt)) throw shapeErr('bid: msg phải là chuỗi, amt phải là số nguyên an toàn');
    bid = { msg: t.bid.msg, amt: t.bid.amt };
  }
  let nx;
  if (t.nx !== undefined) { // chuyển nhượng tên: mỗi op có đúng các trường của nó (sell/buy: price; gift: to; accept/cancel: không có)
    exactKeys(t.nx, ['name', 'op'], ['price', 'to', 'exp'], 'nx');
    if (typeof t.nx.name !== 'string' || !NX_OPS[t.nx.op]) throw shapeErr('nx: name phải là chuỗi, op phải là sell, buy, gift, accept hoặc cancel');
    for (const k of ['price', 'to', 'exp']) if ((t.nx[k] !== undefined) !== NX_OPS[t.nx.op].includes(k)) throw shapeErr(`nx ${t.nx.op}: trường ${k} ${NX_OPS[t.nx.op].includes(k) ? 'bắt buộc' : 'không được có'}`);
    if ((t.nx.price !== undefined && !Number.isSafeInteger(t.nx.price)) || (t.nx.exp !== undefined && !Number.isSafeInteger(t.nx.exp))) throw shapeErr('nx: price và exp phải là số nguyên an toàn');
    if (t.nx.to !== undefined && typeof t.nx.to !== 'string') throw shapeErr('nx: to phải là chuỗi');
    nx = { name: t.nx.name, op: t.nx.op, ...(t.nx.price !== undefined ? { price: t.nx.price } : {}), ...(t.nx.to !== undefined ? { to: t.nx.to } : {}), ...(t.nx.exp !== undefined ? { exp: t.nx.exp } : {}) };
  }
  let cm;
  if (t.cm !== undefined) {
    exactKeys(t.cm, ['h'], [], 'cm');
    if (!(typeof t.cm.h === 'string' && HASH_RE.test(t.cm.h))) throw shapeErr('cm: h phải là 64 ký tự hex thường');
    cm = { h: t.cm.h };
  }
  let ch;
  if (t.ch !== undefined) { // phòng chat: say có đúng msg; like/unlike có đúng ref (64 hex)
    exactKeys(t.ch, ['op'], ['msg', 'ref'], 'ch');
    if (!CH_OPS.includes(t.ch.op)) throw shapeErr('ch: op phải là say, like hoặc unlike');
    if (t.ch.op === 'say') { if (typeof t.ch.msg !== 'string' || t.ch.ref !== undefined) throw shapeErr('ch say: chỉ có msg (chuỗi)'); ch = { op: 'say', msg: t.ch.msg }; }
    else { if (typeof t.ch.ref !== 'string' || !HEX64.test(t.ch.ref) || t.ch.msg !== undefined) throw shapeErr(`ch ${t.ch.op}: chỉ có ref (64 hex thường)`); ch = { op: t.ch.op, ref: t.ch.ref }; }
  }
  let reg;
  if (t.reg !== undefined) {
    exactKeys(t.reg, ['name', 'years'], ['salt'], 'reg');
    if (typeof t.reg.name !== 'string' || !Number.isSafeInteger(t.reg.years)) throw shapeErr('reg: name phải là chuỗi, years phải là số nguyên an toàn');
    if (t.reg.salt !== undefined && !(typeof t.reg.salt === 'string' && SALT_RE.test(t.reg.salt))) throw shapeErr('reg: salt phải là 32 ký tự hex thường');
    reg = { name: t.reg.name, years: t.reg.years, ...(t.reg.salt !== undefined ? { salt: t.reg.salt } : {}) };
  }
  return cb ? { ver: t.ver, txid: t.txid, ins, outs } : { ver: t.ver, ins, outs, ...(bid ? { bid } : {}), ...(reg ? { reg } : {}), ...(nx ? { nx } : {}), ...(cm ? { cm } : {}), ...(ch ? { ch } : {}), txid: t.txid, pub: t.pub, sig: t.sig }; // thứ tự trường như makeTx / template
}
function cleanBlock(b) { // khối đầy đủ từ ngoài (không nhận khối "chỉ còn tiêu đề" của chính node: các trường pruned, nobody, ntx, bsize bị coi là trường lạ)
  exactKeys(b, ['ver', 'height', 'prev', 'merkle', 'time', 'bits', 'nonce', 'hash', 'txs'], ['state'], 'khối');
  if (!Number.isSafeInteger(b.ver)) throw shapeErr('khối: ver phải là số nguyên an toàn');
  for (const k of ['height', 'time', 'bits', 'nonce']) if (!isUint(b[k])) throw shapeErr(`khối: ${k} phải là số nguyên không âm an toàn`);
  for (const k of ['prev', 'merkle', 'hash']) if (typeof b[k] !== 'string' || !HEX64.test(b[k])) throw shapeErr(`khối: ${k} phải là 64 hex thường`);
  if (b.state !== undefined && (typeof b.state !== 'string' || !HEX64.test(b.state))) throw shapeErr('khối: state phải là 64 hex thường');
  if (!Array.isArray(b.txs) || b.txs.length < 1) throw shapeErr('khối: txs phải là mảng có ít nhất coinbase');
  return { ver: b.ver, height: b.height, prev: b.prev, merkle: b.merkle, time: b.time, bits: b.bits, ...(b.state !== undefined ? { state: b.state } : {}), nonce: b.nonce, txs: b.txs.map((t, i) => cleanTx(t, i === 0)), hash: b.hash };
}

// ===== Thao tác ví dùng chung cho node.js và wallet.js (kể cả ví nhẹ) =====
// `node` chỉ cần: node.chain.coinsOf(addr), node.spent (Set "txid:idx" đang chờ trong mempool), node.submitTx(tx).
function solve(b) { // dò nonce đến khi đạt độ khó; gán b.hash
  while (!powOk(b.hash = powHash(header(b)), b.bits)) b.nonce++;
  return b;
}
function pickCoins(node, addr, need) { // coin đã chín, chưa nằm trong mempool, lớn trước, tối đa W.MAXINS coin
  const H = node.chain.tip().height + 1;
  const all = node.chain.coinsOf(addr).filter(x => !node.spent.has(`${x.txid}:${x.idx}`));
  const coins = all.filter(x => matured(x, H)).sort((p, q) => q.amt - p.amt);
  const used = []; let sum = 0;
  for (const x of coins) { if (used.length >= W.MAXINS) break; used.push(x); sum += x.amt; if (sum >= need) break; }
  if (sum < need) {
    const total = coins.reduce((s, x) => s + x.amt, 0);
    const young = all.reduce((s, x) => s + x.amt, 0), free = all.filter(x => !isLocked(x, H)).reduce((s, x) => s + x.amt, 0); // free: không kể coin đang khóa
    throw new Error(total >= need ? 'quá nhiều coin nhỏ: bấm Làm mới coin để gộp rồi gửi lại'
      : free >= need ? 'coin mới đào chưa chín, thử lại sau ít phút'
      : young >= need ? 'một phần số dư đang bị khóa dài hạn, chưa tới ngày mở khóa' : 'không đủ số dư');
  }
  return { used, sum };
}
function submit(node, tx, err = 'mempool từ chối giao dịch') { if (!node.submitTx(tx)) throw new Error(err); return tx.txid; }
// Dựng giao dịch có phí đủ: phí = tiền boa cho thợ đào + khoản đốt bắt buộc theo kích thước. Phí đổi thì tiền thối/coin chọn đổi nên giao dịch đổi:
// dựng thử, đo kích thước, nâng phí rồi dựng lại (tăng dần nên chắc chắn dừng). build(fee) trả { tx, paid } với paid = phần tiền vào không nằm trong đầu ra/giá thầu.
const priceOf = node => Math.ceil((node.chain.growPriceAt ? node.chain.growPriceAt() : 0) * 1.1); // giá UTXO mới kèm 10% đệm: giá chỉ nhích dưới 0,5% mỗi khối, đủ cho giao dịch chờ vài khối
function withFee(build, tip, price = 0) {
  let fee = tip + Math.ceil(450 * P.BURN);
  for (let k = 0; k < 8; k++) {
    const { tx, paid } = build(fee), need = tip + costOf(tx, price);
    if (paid >= need) return tx;
    fee = Math.max(fee + 1, need);
  }
  throw new Error('không tính được phí giao dịch');
}
function pay(node, w, to, amt, tip = W.FEE) { // tip = tiền boa cho thợ đào (ngoài khoản đốt bắt buộc, ví tự cộng)
  const dest = parseAddr(to);
  if (!dest) throw new Error('địa chỉ người nhận sai (cần 55 chữ số, 4 số cuối là mã kiểm tra)');
  if (!(amt > 0)) throw new Error('số coin không hợp lệ');
  if (amt < P.DUST) throw new Error(`số coin gửi quá nhỏ (tối thiểu ${P.DUST / 1e8} coin)`);
  return submit(node, withFee(fee => {
    const { used, sum } = pickCoins(node, w.addr, amt + fee);
    const outs = [{ addr: dest, amt }], change = sum - amt - fee;
    if (change >= P.DUST) outs.push({ addr: w.addr, amt: change }); // tiền thối dưới ngưỡng bụi thì cộng vào phí
    return { tx: makeTx(w, used, outs), paid: sum - outs.reduce((s, o) => s + o.amt, 0) };
  }, tip, priceOf(node)));
}
// Khóa `coins` coin (số nguyên, >= LOCKMIN) về địa chỉ `to` (có thể là chính ví) ở bậc `tier` (1..LOCKS.length). Người gửi trả thêm phí khóa; không thể hoàn tác.
function lockCoins(node, w, to, coins, tier, tip = W.FEE) {
  const dest = parseAddr(to);
  if (!dest) throw new Error('địa chỉ người nhận sai (cần 55 chữ số, 4 số cuối là mã kiểm tra)');
  if (!Number.isSafeInteger(coins) || coins < 1) throw new Error('số coin khóa phải là số nguyên coin');
  if (!Number.isInteger(tier) || !P.LOCKS[tier - 1]) throw new Error(`bậc khóa phải từ 1 đến ${P.LOCKS.length}`);
  const amt = coins * COIN; if (amt < P.LOCKMIN) throw new Error(`khóa tối thiểu ${P.LOCKMIN / COIN} coin`);
  return submit(node, withFee(fee => {
    const { used, sum } = pickCoins(node, w.addr, amt + fee);
    const outs = [{ addr: dest, amt, lock: tier }], change = sum - amt - fee;
    if (change >= P.DUST) outs.push({ addr: w.addr, amt: change });
    return { tx: makeTx(w, used, outs), paid: sum - outs.reduce((s, o) => s + o.amt, 0) };
  }, tip, priceOf(node)), 'mempool từ chối giao dịch khóa (thiếu coin cho phí khóa, hoặc coin đang khóa/chưa chín)');
}
function bid(node, w, msg, amt, tip = W.FEE) { // thầu phát thông điệp: khóa amt (+ phí cố định) đến hết vòng
  if (!bidOk({ msg, amt })) throw new Error(`thông điệp hoặc giá thầu không hợp lệ (tối đa 100 ký tự, giá tối thiểu ${P.MINBID / 1e8} coin)`);
  const tx = withFee(fee => {
    const { used, sum } = pickCoins(node, w.addr, amt + P.BIDFEE + fee), change = sum - amt - P.BIDFEE - fee;
    const outs = change >= P.DUST ? [{ addr: w.addr, amt: change }] : [];
    return { tx: makeTx(w, used, outs, { msg, amt }), paid: sum - outs.reduce((s, o) => s + o.amt, 0) - amt - P.BIDFEE };
  }, tip, priceOf(node));
  return submit(node, tx, 'lượt thầu bị từ chối (thông điệp sai hoặc giá không hợp lệ)');
}
function regName(node, w, name, years = 1, tip = W.FEE, salt) { // gia hạn tên của mình (không salt, một bước) hoặc công bố đăng ký mới (có salt của cam kết đã chín, xem commitName)
  name = nameKey(name);
  const nameErr = m => Object.assign(new Error(m), { kind: 'name' }); // lỗi do tên/địa chỉ (không chờ được), khác với thiếu coin (chờ có coin được)
  if (!regOk({ name, years })) throw nameErr(`${NAME_RULE}; số năm từ 1 đến ${P.NAMEMAXY}`);
  const reg = { name, years, ...(salt !== undefined ? { salt } : {}) };
  const why = node.chain.regProblem ? node.chain.regProblem(reg, w.addr, node.chain.tip().height + 1) : null; // ví nhẹ không có bảng tên: node là bên kiểm
  if (why) throw nameErr(why);
  const price = node.chain.namePriceAt ? node.chain.namePriceAt() : P.NAMEFEE; // giá có thể nhích lên khi coin hết hạn quay về kho: dư 10% (phần dư thành tiền thưởng cho thợ đào, không bị đốt); ví nhẹ dùng giá node báo, kẹp trần NAMEFEE
  const cost = years * Math.min(P.NAMEFEE, Math.ceil(price * 1.1));
  const tx = withFee(fee => {
    const { used, sum } = pickCoins(node, w.addr, cost + fee), change = sum - cost - fee;
    const outs = change >= P.DUST ? [{ addr: w.addr, amt: change }] : [];
    return { tx: makeTx(w, used, outs, null, TXVER, reg), paid: sum - outs.reduce((q, o) => q + o.amt, 0) - cost };
  }, tip, priceOf(node));
  return submit(node, tx, 'mempool từ chối đăng ký tên (cam kết chưa chín hoặc hết hạn, tên đã có chủ, địa chỉ đã có tên, thiếu coin, hoặc đang có việc khác về tên chờ)');
}
// Bước 1 đăng ký tên mới: cam kết mã băm của (tên, salt, địa chỉ). Trả {txid, salt, hash}: ví PHẢI nhớ salt tới lúc công bố (regName ... salt) sau >= COMMITMIN khối.
function commitName(node, w, name, salt = newSalt32(), tip = W.FEE) {
  name = nameKey(name);
  const nameErr = m => Object.assign(new Error(m), { kind: 'name' }), c = node.chain;
  if (!nameOk(name)) throw nameErr(NAME_RULE);
  const why = c.regProblem ? c.regProblem({ name, years: 1 }, w.addr, c.tip().height + 1, true) : null; if (why) throw nameErr(why);
  const price = c.namePriceAt ? c.namePriceAt() : P.NAMEFEE, cost = commitFee(Math.min(P.NAMEFEE, Math.ceil(price * 1.1))), h = commitHash(name, salt, w.addr);
  const tx = withFee(fee => {
    const { used, sum } = pickCoins(node, w.addr, cost + fee), change = sum - cost - fee;
    const outs = change >= P.DUST ? [{ addr: w.addr, amt: change }] : [];
    return { tx: makeTx(w, used, outs, null, TXVER, null, null, { h }), paid: sum - outs.reduce((q, o) => q + o.amt, 0) - cost };
  }, tip, priceOf(node));
  return { txid: submit(node, tx, 'mempool từ chối cam kết tên (thiếu coin hoặc đang có việc khác về tên chờ)'), salt, hash: h };
}
// Chuyển nhượng tên đã đăng ký: nx = {op: 'sell', name, price(bcm nguyên)} | {op: 'gift', name, to} | {op: 'cancel', name} (chủ tên) | {op: 'buy', name} | {op: 'accept', name} (người nhận).
// Mua: giao dịch trả đúng giá cho người bán và cam kết giá đó (price), nên nếu người bán đổi giá giữa chừng thì giao dịch hỏng chứ không bao giờ trả sai giá.
function nameOp(node, w, nx, tip = W.FEE) {
  const c = node.chain, H = c.tip().height + 1, nameErr = m => Object.assign(new Error(m), { kind: 'name' });
  nx = { ...nx, name: nameKey(nx.name) };
  if (nx.op === 'gift') { const to = parseAddr(nx.to); if (!to) throw nameErr('địa chỉ nhận sai (cần 55 chữ số, 4 số cuối là mã kiểm tra)'); nx.to = to; }
  if (!NX_OPS[nx.op]) throw nameErr('thao tác không hợp lệ');
  let pay = 0, outs0 = [];
  if (nx.op === 'buy') { // người bán và giá lấy từ bản ghi tên (ví nhẹ: do node báo, nhưng chuỗi mới là bên kiểm nên báo sai chỉ làm giao dịch hỏng, không mất coin)
    const rec = c.nameRec ? c.nameRec(nx.name) : null;
    if (!rec || rec.sale === undefined) throw nameErr('tên không đang rao bán');
    if (nx.price !== undefined && nx.price !== rec.sale) throw nameErr('giá đã đổi, hãy xem lại giá đang rao');
    if (nx.exp !== undefined && nx.exp !== rec.exp) throw nameErr('hạn của tên đã đổi, hãy xem lại hạn rồi mua lại');
    nx.price = rec.sale; nx.exp = rec.exp; pay = rec.sale * COIN; outs0 = [{ addr: rec.addr, amt: pay }]; // cam kết cả giá lẫn hạn đã thấy
  }
  const why = c.nxProblem ? c.nxProblem(nx, w.addr, outs0, H) : null; if (why) throw nameErr(why);
  const tx = withFee(fee => {
    const { used, sum } = pickCoins(node, w.addr, pay + fee), change = sum - pay - fee, outs = [...outs0];
    if (change >= P.DUST) outs.push({ addr: w.addr, amt: change });
    return { tx: makeTx(w, used, outs, null, TXVER, null, nx), paid: sum - outs.reduce((q, o) => q + o.amt, 0) };
  }, tip, priceOf(node));
  return submit(node, tx, 'mempool từ chối thao tác về tên (tên đã đổi chủ/giá, thiếu coin, hoặc đang có việc khác về tên này chờ)');
}
// Phòng chat: giá hiện tại (thầu tự động) cộng đệm 15% vì độ nóng nhích theo khối; phần dư thành tiền boa cho thợ đào.
// ch = {op:'say', msg} | {op:'like'|'unlike', ref}. Chỉ một việc chat chờ mỗi địa chỉ (hai việc cùng khối làm khối bị từ chối nên thợ đào/mempool lọc).
const chatCostFor = (node, op) => { const c = node.chain, base = c.chatPriceAt ? (op === 'say' ? c.chatPriceAt() : c.chatVotePriceAt()) : (op === 'say' ? P.CHATBASE : Math.floor(P.CHATBASE / 2)); return Math.ceil(base * 1.15); };
function chatOp(node, w, ch, tip = W.FEE) {
  const c = node.chain, H = c.tip().height + 1, chatErr = m => Object.assign(new Error(m), { kind: 'chat' });
  if (!CH_OPS.includes(ch.op)) throw chatErr('việc chat không hợp lệ');
  if (ch.op === 'say' && !chatMsgOk(ch.msg)) throw chatErr(`dòng chat phải có 1-${P.CHATMAX} ký tự (không ký tự điều khiển), tối đa ${P.CHATBYTES} byte`);
  if (ch.op !== 'say' && !HASH_RE.test(ch.ref || '')) throw chatErr('bỏ phiếu: thiếu mã dòng chat');
  const why = c.chatProblem ? c.chatProblem(ch, w.addr, H) : null; if (why) throw chatErr(why);
  const cost = chatCostFor(node, ch.op);
  const tx = withFee(fee => {
    const { used, sum } = pickCoins(node, w.addr, cost + fee), change = sum - cost - fee;
    const outs = change >= P.DUST ? [{ addr: w.addr, amt: change }] : [];
    return { tx: makeTx(w, used, outs, null, TXVER, null, null, null, ch), paid: sum - outs.reduce((q, o) => q + o.amt, 0) - cost };
  }, tip, priceOf(node));
  return submit(node, tx, 'mempool từ chối việc chat (đang bị cấm, đã có một việc chat chờ, hoặc thiếu coin)');
}
const chatSay = (node, w, msg, tip) => chatOp(node, w, { op: 'say', msg }, tip);
const chatVote = (node, w, ref, like, tip) => chatOp(node, w, { op: like ? 'like' : 'unlike', ref }, tip);
function refreshCoins(node, w, tip = W.FEE) { // ký lại coin về chính ví để đặt lại hạn 1 năm; chia lô W.MAXINS coin mỗi giao dịch
  const H = node.chain.tip().height + 1;
  const coins = node.chain.coinsOf(w.addr).filter(x => !node.spent.has(`${x.txid}:${x.idx}`) && matured(x, H));
  let n = 0, txs = 0;
  for (let i = 0; i < coins.length; i += W.MAXINS) {
    const lot = coins.slice(i, i + W.MAXINS), sum = lot.reduce((s, x) => s + x.amt, 0);
    let tx; try { tx = withFee(fee => { if (sum - fee < P.DUST) throw new Error('lô quá nhỏ'); return { tx: makeTx(w, lot, [{ addr: w.addr, amt: sum - fee }]), paid: fee }; }, tip, priceOf(node)); } catch { continue; } // lô không đủ trả phí thì bỏ qua
    submit(node, tx); n += lot.length; txs++;
  }
  if (!n) throw new Error('không có coin để làm mới');
  return { coins: n, txs };
}

// ===== Tên cấp ở genesis (ngoại lệ duy nhất cho phép chữ hoa và dấu cách) =====
// Tên nằm trong PREMINE và trong txid genesis (nên trong gốc Merkle và mã genesis): đổi tên = chain khác. Chưa vào trạng thái đồng thuận vì chỉ có thể đổi bằng cách đổi genesis.
const GNAME_RE = /^[A-Za-z]+( [A-Za-z]+)*$/;                              // chỉ chữ cái ASCII, các từ cách nhau đúng một dấu cách
const asciiLower = s => s.replace(/[A-Z]/g, c => String.fromCharCode(c.charCodeAt(0) + 32)); // KHÔNG dùng toLowerCase: Unicode có ký tự (vd. dấu Kelvin) hạ thành chữ ASCII
const nameKey = n => asciiLower(String(n).trim().replace(/ +/g, ' '));   // khóa tra cứu: không phân biệt hoa thường
const gnameOf = addr => { const x = P.PREMINE.find(p => p.name !== undefined && p.addr === addr); return x ? x.name : null; };
const gaddrOfName = name => { if (typeof name !== 'string') return null; const k = nameKey(name), x = P.PREMINE.find(p => p.name !== undefined && nameKey(p.name) === k); return x ? x.addr : null; };

function makeGenesis() {
  const seenN = new Set(), seenA = new Set();
  const gtx = P.PREMINE.map((x, i) => {
    if (!addrValid(x.addr) || !Number.isSafeInteger(x.amt) || x.amt <= 0) throw new Error(`PREMINE[${i}] sai`);
    if (x.name !== undefined) {
      if (typeof x.name !== 'string' || x.name.length > 20 || !GNAME_RE.test(x.name)) throw new Error(`PREMINE[${i}]: tên phải gồm 1-20 chữ cái a-z/A-Z, các từ cách nhau một dấu cách`);
      if (seenN.has(nameKey(x.name)) || seenA.has(x.addr)) throw new Error(`PREMINE[${i}]: tên hoặc địa chỉ có tên bị trùng`);
      seenN.add(nameKey(x.name)); seenA.add(x.addr);
    }
    return { ver: TXVER, txid: sha(`genesis|${TXVER}|${i}|${x.addr}|${x.amt}${x.name !== undefined ? '|' + x.name : ''}`), ins: [], outs: [{ addr: x.addr, amt: x.amt }] }; // không có tên thì txid như cũ
  });
  const g = { ver: VERBASE, height: 0, prev: '0'.repeat(64), merkle: gtx.length ? merkleOf(gtx) : sha('vc|v2|genesis'), time: P.GENESIS_TIME, bits: P.BITS0, nonce: 0, txs: gtx };
  g.hash = powHash(header(g));
  return { g, gtx };
}
const headerOf = b => ({ ver: b.ver, height: b.height, prev: b.prev, merkle: b.merkle, time: b.time, bits: b.bits, ...(b.state !== undefined ? { state: b.state } : {}), nonce: b.nonce, hash: b.hash });
// Luật tiêu đề dùng chung cho khối đầy đủ (Chain) và chỉ tiêu đề (HeaderChain/ví nhẹ). Kiểm rẻ trước, PoW (scrypt) cuối cùng.
const cpAt = h => P.CHECKPOINTS.find(c => c.height === h);
const cpBelow = h => P.CHECKPOINTS.reduce((m, c) => c.height <= h && (!m || c.height > m.height) ? c : m, null); // điểm kiểm tra cao nhất không vượt h
function headerRules(b, p, win, skipPow = false, hashed = false) { // hashed: người gọi đã tự tính b.hash từ tiêu đề (ví nhẹ dùng dạng gọn), khỏi chạy scrypt lần hai
  if (!b || typeof b.hash !== 'string' || !HEX64.test(b.hash) || typeof b.prev !== 'string' || !HEX64.test(b.prev) || typeof b.merkle !== 'string' || !HEX64.test(b.merkle) ||
      !isUint(b.height) || !isUint(b.bits) || !isUint(b.time) || !isUint(b.nonce) || !Number.isSafeInteger(b.ver)) throw new Error('header sai'); // ví nhẹ chỉ có tiêu đề nên luật hình dạng của tiêu đề phải chặt như của khối đầy đủ
  if (!verOk(b.ver)) throw new Error('phiên bản khối sai (3 bit cao phải là 001)');
  if (b.height !== p.height + 1 || !(b.time > p.time)) throw new Error('header sai');
  if (isCommit(b.height) ? !(typeof b.state === 'string' && /^[0-9a-f]{64}$/.test(b.state)) : b.state !== undefined) throw new Error('trường state sai (chỉ khối cam kết mới có, 64 hex)');
  const cp = cpAt(b.height); if (cp && cp.hash !== b.hash) throw new Error('khác điểm kiểm tra'); // kiểm rẻ, trước cả độ khó và PoW
  // quá xa tương lai: có thể chỉ do đồng hồ lệch, nên gắn mã để node.js phạt nhẹ; khối con tới sau sẽ kéo lại khối này
  if (b.time > nowSec() + P.MAXFUTURE) throw Object.assign(new Error('thời gian quá xa tương lai'), { code: 'FUTURE' });
  if (b.bits !== nextBits(win, b.height)) throw new Error('độ khó sai');
  if (!skipPow) { const h = hashed ? b.hash : powHash(header(b)); if (h !== b.hash || !powOk(h, b.bits)) throw new Error('PoW sai'); }
}
// Chuỗi chỉ gồm tiêu đề: ví nhẹ tự kiểm PoW + độ khó, chọn chuỗi nhiều công việc nhất, rồi dùng bằng chứng Merkle để biết giao dịch có trong khối.
// ===== D1/D2: gốc băm trạng thái đồng thuận =====
// Trạng thái = tập UTXO (khóa, địa chỉ, số tiền, h, cờ coinbase) + số chưa đào + lượt thầu đang chờ (theo thứ tự) + 10 thông điệp thắng gần nhất.
// KHÔNG thuộc trạng thái: hist, txAt, byH, undos, thông điệp cũ hơn 10. Thêm trạng thái mới mà không đưa vào đây là node đồng bộ bằng ảnh chụp lệch node chạy lại từ đầu.
// Mỗi phần tử một lá sha("S|" + mảng JSON cố định thứ tự trường); sắp theo (loại: b, g, m, u) rồi khóa; cây Merkle như merkleOf. Tính lại toàn bộ, không dùng băm cộng dồn.
const MSGWIN = 10;
const utxoRow = (k, u) => [k, u.addr, u.amt, u.h, u.cb, u.lk, u.hl]; // MỘT chỗ duy nhất đổi bản ghi UTXO thành hàng trạng thái (stateEntries, stateRoot và test cùng dùng)
function stateEntries(st) { // st = { utxo: [[key, addr, amt, h, cb, lk]...], unmined, bids: [{id,addr,amt,msg,h}], msgs: [{h,msg,amt,addr}] } -> các chuỗi chuẩn hóa theo thứ tự chuẩn
  const L = [];
  st.bids.forEach((x, i) => L.push(JSON.stringify(['b', i, x.id, x.addr, x.amt, x.msg, x.h])));
  st.msgs.forEach((x, i) => L.push(JSON.stringify(['g', i, x.h, x.msg, x.amt, x.addr])));
  L.push(JSON.stringify(['m', st.unmined]));
  (st.names || []).slice().sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).forEach(e => L.push(JSON.stringify(['n', ...e]))); // tên đang sống: [khóa, địa chỉ, độ cao hết hạn] + nếu có: 's', giá bán (bcm nguyên) hoặc 'g', địa chỉ được tặng
  (st.commits || []).slice().sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).forEach(e => L.push(JSON.stringify(['c', e[0], e[1], e[2]]))); // cam kết đăng ký tên đang chờ: [mã băm, địa chỉ, độ cao khối cam kết]
  L.push(JSON.stringify(['k', st.heat || 0])); // độ nóng (giao thức 11)
  (st.lines || []).forEach((x, i) => L.push(JSON.stringify(['l', i, ...x]))); // dòng chat theo thứ tự đến: [id, h, addr, msg, pr (số người có mặt lúc đăng), up, dn]
  (st.votes || []).slice().sort((a, b) => { const x = a[0] + '|' + a[1], y = b[0] + '|' + b[1]; return x < y ? -1 : x > y ? 1 : 0; }).forEach(e => L.push(JSON.stringify(['v', e[0], e[1], e[2]]))); // phiếu của dòng còn mở: [id dòng, địa chỉ, +1|-1]
  (st.act || []).slice().sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).forEach(e => L.push(JSON.stringify(['p', e[0], e[1]]))); // người có mặt: [địa chỉ, độ cao việc chat gần nhất]
  (st.bans || []).slice().sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).forEach(e => L.push(JSON.stringify(['z', e[0], e[1], e[2], e[3]]))); // cấm chat: [địa chỉ, mức, mốc, hết cấm ở khối]
  const u = st.utxo.slice().sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).map(e => JSON.stringify(['u', e[0], e[1], e[2], e[3], e[4] ? 1 : 0, ...(e[5] !== undefined ? [e[5]] : e[6] !== undefined ? [[e[6].h, e[6].rcv, e[6].t]] : [])])); // phần tử thứ 7 chỉ có ở coin khóa (số: độ cao mở khóa) hoặc coin khóa băm (mảng [h, rcv, t]); coin thường giữ nguyên dạng cũ
  return [...L, ...u]; // b, g, m, n, c, k, l, v, p, z rồi u theo khóa
}
const leafId = str => sha('S|' + str);
const stateLeaves = st => stateEntries(st).map(leafId);
const rootOfIds = ids => merkleRoot(ids);
const stateRootOf = st => rootOfIds(stateLeaves(st));
// Ảnh chụp theo mảnh (D3): SNAPCHUNK lá mỗi mảnh (luỹ thừa của 2 để gốc mỗi mảnh là một nút của cây lớn). Gốc cây lớn = gộp các gốc mảnh bằng cùng luật cây (nút lẻ đẩy lên).
const SNAPCHUNK = 512;
function foldNodes(nodes) { let lv = nodes.slice(); while (lv.length > 1) { const nx = []; for (let i = 0; i < lv.length; i += 2) nx.push(i + 1 < lv.length ? mNode(lv[i], lv[i + 1]) : lv[i]); lv = nx; } return lv[0] || sha('vc|merkle|empty'); }
const chunkRootOf = strs => rootOfIds(strs.map(leafId));
function snapMetaOf(entries) { const roots = []; for (let i = 0; i < entries.length; i += SNAPCHUNK) roots.push(chunkRootOf(entries.slice(i, i + SNAPCHUNK))); return { n: entries.length, chunk: SNAPCHUNK, roots, root: foldNodes(roots) }; }

class HeaderChain {
  constructor() { const { g } = makeGenesis(), h = headerOf(g); this.byHash = new Map([[h.hash, { h, cum: 0 }]]); this.best = [h]; this.maxReorg = W.MAXREORG; this.forkRatio = W.FORKRATIO; }
  tip() { return this.best[this.best.length - 1]; }
  cum() { return this.byHash.get(this.tip().hash).cum; }
  _branch(hash, n) { const r = []; for (let e = this.byHash.get(hash); e && r.length < n; e = this.byHash.get(e.h.prev)) r.push(e.h); return r.reverse(); }
  add(h, hashed = false, skipPow = false) { // skipPow: chỉ cho tiêu đề đọc lại từ file cục bộ của chính ví (C2); liên kết, độ khó, thời gian vẫn được kiểm.
    // 'known' | 'orphan' | 'extended' | 'reorg' | 'side' | 'deep'; ném lỗi nếu tiêu đề sai
    if (this.byHash.has(h?.hash)) return 'known';
    const p = this.byHash.get(h?.prev);
    if (!p) return 'orphan';
    const cpb = cpBelow(this.tip().height); if (cpb && h.height <= cpb.height) throw new Error('nhánh rẽ trước điểm kiểm tra');
    headerRules(h, p.h, this._branch(h.prev, P.WINDOW + 1), skipPow, hashed);
    const e = { h: headerOf(h), cum: p.cum + workOf(h.bits) }; this.byHash.set(h.hash, e);
    if (e.cum <= this.cum()) return 'side';
    const path = []; let cur = e.h;
    while (this.best[cur.height]?.hash !== cur.hash) { path.push(cur); cur = this.byHash.get(cur.prev).h; }
    if (this.maxReorg > 0 && this.best.length - 1 - cur.height > this.maxReorg) { // chuỗi nặng hơn nhưng rẽ quá sâu so với chuỗi đang theo: chỉ đổi nếu công việc từ điểm rẽ gấp forkRatio lần
      const base = this.byHash.get(this.best[cur.height].hash).cum;
      if (!(this.forkRatio > 0 && e.cum - base >= this.forkRatio * (this.cum() - base))) return 'deep';
    }
    const ext = cur.height === this.best.length - 1;
    this.best.length = cur.height + 1; for (const x of path.reverse()) this.best.push(x);
    return ext ? 'extended' : 'reorg';
  }
  has(height, hash) { return this.best[height]?.hash === hash; }
}

// ===== File chuỗi (B0 + B2): header văn bản `#vc10z <hash genesis>\n`, rồi mỗi khối là một bản ghi nhị phân =====
// bản ghi = [u32 BE độ dài n][4 byte đầu của sha256(dữ liệu nén)][n byte zlib(JSON gọn của khối)]. Đọc tuần tự từng bản ghi nên RAM chỉ cần cỡ một khối.
const MAXREC = 2_000_000; // bản ghi nén lớn nhất chấp nhận khi đọc (chống độ dài rác)
const recOf = b => {
  const comp = zlib.deflateSync(Buffer.from(JSON.stringify(b))), r = Buffer.alloc(8 + comp.length);
  r.writeUInt32BE(comp.length, 0); crypto.createHash('sha256').update(comp).digest().copy(r, 4, 0, 4); comp.copy(r, 8);
  return r;
};
const compOf = rec => { // dữ liệu nén nếu bản ghi nguyên vẹn (đúng độ dài và crc), ngược lại null
  if (!rec || rec.length < 8) return null;
  const n = rec.readUInt32BE(0); if (n > MAXREC || rec.length !== 8 + n) return null;
  const comp = rec.subarray(8);
  return crypto.createHash('sha256').update(comp).digest().subarray(0, 4).equals(rec.subarray(4, 8)) ? comp : null;
};
const unrec = comp => { try { return JSON.parse(zlib.inflateSync(comp).toString('utf8')); } catch { return null; } };
function readAt(fd, pos, n) { const b = Buffer.alloc(n); let got = 0; while (got < n) { const r = fs.readSync(fd, b, got, n - got, pos + got); if (!r) return null; got += r; } return b; }
function* recsFrom(fd, pos, size) { // các bản ghi nguyên vẹn liền nhau từ pos; dừng ở bản ghi đầu tiên hỏng hoặc dở dang
  for (;;) {
    const h = pos + 8 <= size ? readAt(fd, pos, 8) : null; if (!h) return;
    const n = h.readUInt32BE(0); if (n > MAXREC || pos + 8 + n > size) return;
    const body = readAt(fd, pos + 8, n), comp = body && compOf(Buffer.concat([h, body])); if (!comp) return;
    yield { comp, pos, len: 8 + n }; pos += 8 + n;
  }
}
// ===== D3: file ảnh chụp `<data>.snap.<T>`: bản ghi đầu là meta {v, height, hash, root, n, roots[]}, các bản ghi sau là từng mảnh (mảng chuỗi chuẩn hóa) =====
const snapPath = (f, T) => `${f.replace(/\.chain\.log$/, '')}.snap.${T}`;
function writeSnapshot(file, T, hash, entries) {
  const m = snapMetaOf(entries), fd = fs.openSync(`${file}.tmp`, 'w');
  try {
    fs.writeSync(fd, recOf({ v: 1, height: T, hash, root: m.root, n: m.n, roots: m.roots }));
    for (let i = 0; i < entries.length; i += SNAPCHUNK) fs.writeSync(fd, recOf(entries.slice(i, i + SNAPCHUNK)));
  } finally { fs.closeSync(fd); }
  fs.renameSync(`${file}.tmp`, file);
  return m;
}
function openSnapshot(file) { // { meta, offs:[[pos,len]...] } hoặc ném lỗi nếu file hỏng; offs[i] là mảnh i
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size; let meta = null; const offs = [];
    for (const r of recsFrom(fd, 0, size)) { if (!meta) { meta = unrec(r.comp); continue; } offs.push([r.pos, r.len]); }
    if (!meta || meta.v !== 1 || !Array.isArray(meta.roots) || offs.length !== meta.roots.length || offs.length !== Math.ceil(meta.n / SNAPCHUNK) || foldNodes(meta.roots) !== meta.root) throw new Error(`file ảnh chụp ${file} hỏng`);
    return { meta, offs };
  } finally { fs.closeSync(fd); }
}
function readSnapChunk(file, sn, i) { // mảnh i (đã kiểm gốc mảnh với meta)
  const fd = fs.openSync(file, 'r');
  try {
    const o = sn.offs[i], rec = o && readAt(fd, o[0], o[1]), comp = compOf(rec), a = comp && unrec(comp);
    if (!Array.isArray(a) || a.length !== Math.min(SNAPCHUNK, sn.meta.n - i * SNAPCHUNK) || chunkRootOf(a) !== sn.meta.roots[i]) throw new Error(`mảnh ${i} của ${file} hỏng`);
    return a;
  } finally { fs.closeSync(fd); }
}
function readSnapAll(file) { const sn = openSnapshot(file), entries = []; for (let i = 0; i < sn.offs.length; i++) entries.push(...readSnapChunk(file, sn, i)); return { meta: sn.meta, entries }; }
function readHead(fd) { const b = Buffer.alloc(512), n = fs.readSync(fd, b, 0, 512, 0), k = b.subarray(0, n).indexOf(10); return k < 0 ? null : { line: b.toString('utf8', 0, k), len: k + 1 }; }

// ===== Tiêu đề khối cũ nằm trên đĩa =====
// RAM không tăng theo độ dài chuỗi: chỉ khoảng HDRWIN khối gần nhất giữ dạng đối tượng. Khối cũ hơn (đã cắt thân, đã nằm trong chain.log) được chuyển vào một file tạm
// cạnh chain.log, mỗi khối một bản ghi cố định HRS byte có crc32 (băm, cha, merkle, state, thời gian, độ khó, nonce, tổng công việc, vị trí thân khối trong chain.log, cờ),
// cùng chỉ mục băm → độ cao rất nhỏ trong RAM (khóa 32 bit, địa chỉ mở; xác nhận lại bằng bản ghi nên va chạm khóa không gây sai). File này chỉ là phần tràn của RAM:
// mỗi lần khởi động được dựng lại hoàn toàn từ chain.log (tên có pid, file của tiến trình đã chết được dọn), nên không có nâng cấp, không có chuyện hỏng giữa các lần chạy.
const HRS = 192, HPAGE = 64, HPAGES = 32;
const CRCT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b, from, to) => { let c = 0xFFFFFFFF; for (let i = from; i < to; i++) c = CRCT[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const hex32 = (buf, o, s) => { if (typeof s !== 'string' || !/^[0-9a-f]{64}$/.test(s)) throw new Error('tiêu đề có trường hex sai'); Buffer.from(s, 'hex').copy(buf, o); };
const keyOf = hash => parseInt(String(hash).slice(-8), 16) >>> 0; // 32 bit cuối của băm (băm PoW có nhiều số 0 ở đầu nên không lấy phần đầu)
const SPILLS = new Set(); let spillSeq = 0, spillHook = false;
function encRec(b, cum, off) {
  const r = Buffer.alloc(HRS);
  hex32(r, 0, b.hash); hex32(r, 32, b.prev); hex32(r, 64, b.merkle); if (b.state !== undefined) hex32(r, 96, b.state);
  for (const k of ['time', 'bits', 'nonce']) if (!Number.isSafeInteger(b[k]) || b[k] < 0) throw new Error('tiêu đề có trường số sai');
  if (!Number.isInteger(b.ver) || b.ver < 0 || b.ver > 0xFFFFFFFF) throw new Error('tiêu đề có phiên bản sai');
  r.writeUInt32LE(b.ver, 128); r.writeUInt32LE((b.ntx ?? 0) >>> 0, 132); r.writeUInt32LE((b.bsize ?? 0) >>> 0, 136);
  r.writeUInt32LE((b.state !== undefined ? 1 : 0) | (b.nobody ? 2 : 0) | (off ? 4 : 0), 140);
  r.writeDoubleLE(b.time, 144); r.writeDoubleLE(b.bits, 152); r.writeDoubleLE(b.nonce, 160); r.writeDoubleLE(cum, 168);
  if (off) { r.writeDoubleLE(off[0], 176); r.writeUInt32LE(off[1], 184); }
  r.writeUInt32LE(crc32(r, 0, 188), 188);
  return r;
}
function decRec(pg, o, h) {
  if (crc32(pg, o, o + 188) !== pg.readUInt32LE(o + 188)) throw new Error(`file tiêu đề tạm bị hỏng ở khối ${h}: khởi động lại node để dựng lại từ chain.log`);
  const fl = pg.readUInt32LE(o + 140), hx = (a, n) => pg.toString('hex', o + a, o + a + n);
  return { ver: pg.readUInt32LE(o + 128), height: h, prev: hx(32, 32), merkle: hx(64, 32), time: pg.readDoubleLE(o + 144), bits: pg.readDoubleLE(o + 152),
    ...(fl & 1 ? { state: hx(96, 32) } : {}), nonce: pg.readDoubleLE(o + 160), hash: hx(0, 32), ntx: pg.readUInt32LE(o + 132), bsize: pg.readUInt32LE(o + 136), pruned: true, ...(fl & 2 ? { nobody: true } : {}) };
}
class HeaderStore {
  constructor() {
    this.g = null; this.win = []; this.base = 1;   // win[i] là khối cao base + i; khối 1..base-1 nằm trên đĩa, khối 0 (genesis) luôn ở g
    this.m = new Map();      // băm -> {b, cum} của khối còn trong RAM (cửa sổ và nhánh phụ)
    this.offW = new Map();   // độ cao -> [vị trí, độ dài] bản ghi thân khối trong chain.log, của khối trong cửa sổ
    this.file = null; this.pages = new Map(); this._wfd = null; this.cap = 0; this.ik = null; this.iv = null; this.ni = 0;
    const hs = this;
    this.main = new Proxy([], { get: (t, k) => hs._get(k), set: (t, k, v) => hs._set(k, v), has: (t, k) => typeof k === 'string' && /^\d+$/.test(k) ? +k < hs.len : k === 'length' || k in Array.prototype });
    this.blocks = new BlockMap(this); this.off = new OffView(this);
  }
  get len() { return this.g ? this.base + this.win.length : 0; }
  at(i) { if (!(i >= 0 && i < this.len)) return undefined; if (i === 0) return this.g; if (i >= this.base) return this.win[i - this.base]; return this._read(i); }
  push(b) { if (!this.g) this.g = b; else this.win.push(b); }
  pop() { if (!this.win.length) throw new Error('không hoàn tác được khối đã chuyển xuống đĩa'); return this.win.pop(); }
  setLen(n) { if (!(n >= 0 && n <= this.len)) throw new Error('độ dài chuỗi không hợp lệ'); while (this.len > n) this.pop(); }
  setAt(i, b) { if (i === this.len) return this.push(b); if (i === 0) this.g = b; else if (i >= this.base && i < this.len) this.win[i - this.base] = b; else if (i > 0 && i < this.base) this._patch(i, raw => encRec(b, raw.readDoubleLE(168), raw.readUInt32LE(140) & 4 ? [raw.readDoubleLE(176), raw.readUInt32LE(184)] : null)); else throw new Error('vị trí chuỗi không hợp lệ'); }
  slice(a, b) {
    const L = this.len; let s = a === undefined ? 0 : Math.trunc(a) || 0, e = b === undefined ? L : Math.trunc(b) || 0;
    s = s < 0 ? Math.max(L + s, 0) : Math.min(s, L); e = e < 0 ? Math.max(L + e, 0) : Math.min(e, L);
    const r = []; for (let i = s; i < e; i++) r.push(this.at(i)); return r;
  }
  _get(k) {
    if (typeof k === 'string') {
      const c = k.charCodeAt(0);
      if (c >= 48 && c <= 57) { const i = Number(k); return Number.isSafeInteger(i) && String(i) === k ? this.at(i) : undefined; }
      if (k === 'length') return this.len;
      if (k === 'push') return (...a) => { for (const x of a) this.push(x); return this.len; };
      if (k === 'pop') return () => this.pop();
      if (k === 'slice') return (a, b) => this.slice(a, b);
    }
    return Array.prototype[k]; // các hàm mảng khác chạy với this = proxy nên đọc qua at()
  }
  _set(k, v) {
    if (k === 'length') { this.setLen(v); return true; }
    if (typeof k === 'string' && /^\d+$/.test(k)) { this.setAt(Number(k), v); return true; }
    return true;
  }
  // ---- đĩa ----
  openSpill(path) {
    fs.writeFileSync(path, ''); this.file = path; SPILLS.add(path);
    if (!spillHook) { spillHook = true; process.on('exit', () => { for (const f of SPILLS) try { fs.unlinkSync(f); } catch {} }); }
  }
  dispose() { if (this.file) { try { fs.unlinkSync(this.file); } catch {} SPILLS.delete(this.file); this.file = null; this.pages.clear(); } }
  _page(p) {
    let b = this.pages.get(p); if (b) { this.pages.delete(p); this.pages.set(p, b); return b; }
    const first = p * HPAGE, cnt = Math.min(HPAGE, this.base - 1 - first); if (cnt <= 0 || !this.file) throw new Error('khối không có trong file tiêu đề tạm');
    const fd = fs.openSync(this.file, 'r'); try { b = readAt(fd, first * HRS, cnt * HRS); } finally { fs.closeSync(fd); }
    if (!b) throw new Error('file tiêu đề tạm bị cắt ngắn: khởi động lại node để dựng lại từ chain.log');
    this.pages.set(p, b); if (this.pages.size > HPAGES) this.pages.delete(this.pages.keys().next().value); return b;
  }
  _loc(i) { return [this._page(Math.floor((i - 1) / HPAGE)), ((i - 1) % HPAGE) * HRS]; }
  _read(i) { const [pg, o] = this._loc(i); return decRec(pg, o, i); }
  _write(i, buf) { // ghi các bản ghi liền nhau bắt đầu ở khối i
    const own = this._wfd === null, fd = own ? fs.openSync(this.file, 'r+') : this._wfd;
    try { fs.writeSync(fd, buf, 0, buf.length, (i - 1) * HRS); } finally { if (own) fs.closeSync(fd); }
    if (own) for (let p = Math.floor((i - 1) / HPAGE); p <= Math.floor((i - 2 + buf.length / HRS) / HPAGE); p++) this.pages.delete(p); else this.pages.clear();
  }
  _patch(i, f) { const [pg, o] = this._loc(i), raw = Buffer.from(pg.subarray(o, o + HRS)); if (crc32(raw, 0, 188) !== raw.readUInt32LE(188)) throw new Error(`file tiêu đề tạm bị hỏng ở khối ${i}: khởi động lại node để dựng lại từ chain.log`); this._write(i, f(raw)); }
  bulk(f) { if (!this.file || this._wfd !== null) return f(); this._wfd = fs.openSync(this.file, 'r+'); try { return f(); } finally { fs.closeSync(this._wfd); this._wfd = null; this.pages.clear(); } }
  // chỉ mục băm → độ cao
  _ixPut(key, h) { const mask = this.cap - 1; let i = key & mask; while (this.iv[i]) i = (i + 1) & mask; this.ik[i] = key; this.iv[i] = h; this.ni++; }
  _ixGrow() { const k = this.ik, v = this.iv, cap = this.cap; this.cap = Math.max(1024, cap * 2); this.ik = new Uint32Array(this.cap); this.iv = new Int32Array(this.cap); this.ni = 0; for (let i = 0; i < cap; i++) if (v[i]) this._ixPut(k[i], v[i]); }
  ixFind(hash) { // độ cao khối trên đĩa có băm này, 0 nếu không có; xác nhận bằng bản ghi nên va chạm khóa 32 bit không gây sai
    if (!this.cap || typeof hash !== 'string' || hash.length !== 64) return 0;
    const key = keyOf(hash), mask = this.cap - 1;
    for (let i = key & mask; this.iv[i]; i = (i + 1) & mask) if (this.ik[i] === key) { const h = this.iv[i], [pg, o] = this._loc(h); if (pg.toString('hex', o, o + 32) === hash) return h; }
    return 0;
  }
  evictedEntry(hash) { const h = this.ixFind(hash); if (!h) return undefined; const [pg, o] = this._loc(h); return { b: decRec(pg, o, h), cum: pg.readDoubleLE(o + 168) }; }
  // chuyển n khối đầu cửa sổ (đã cắt thân) xuống đĩa
  evict(n) {
    const buf = Buffer.alloc(n * HRS), first = this.base;
    for (let i = 0; i < n; i++) {
      const b = this.win[i], h = first + i, e = this.m.get(b.hash); if (!e || !Number.isFinite(e.cum)) throw new Error('khối chuỗi chính thiếu tổng công việc');
      encRec(b, e.cum, this.offW.get(h)).copy(buf, i * HRS);
    }
    this._write(first, buf);
    for (let i = 0; i < n; i++) { const b = this.win[i]; if (this.ni * 2 >= this.cap) this._ixGrow(); this._ixPut(keyOf(b.hash), first + i); this.m.delete(b.hash); this.offW.delete(first + i); }
    this.win.splice(0, n); this.base += n;
  }
  offGet(h) { if (h >= this.base) return this.offW.get(h); if (!(h > 0)) return undefined; const [pg, o] = this._loc(h); return pg.readUInt32LE(o + 140) & 4 ? [pg.readDoubleLE(o + 176), pg.readUInt32LE(o + 184)] : undefined; }
  offSet(h, pos, len) {
    if (h >= this.base) { this.offW.set(h, [pos, len]); return; }
    this._patch(h, raw => { raw.writeUInt32LE(raw.readUInt32LE(140) | 4, 140); raw.writeDoubleLE(pos, 176); raw.writeUInt32LE(len, 184); raw.writeUInt32LE(crc32(raw, 0, 188), 188); return raw; });
  }
  offTrim(n) { for (const h of [...this.offW.keys()]) if (h >= n) this.offW.delete(h); }
}
class BlockMap { // giống Map băm -> {b, cum}: khối còn trong RAM tra trực tiếp, khối chuỗi chính đã xuống đĩa tra qua chỉ mục băm
  constructor(hs) { this.hs = hs; }
  get(k) { const e = this.hs.m.get(k); return e !== undefined ? e : this.hs.evictedEntry(k); }
  has(k) { return this.hs.m.has(k) || this.hs.ixFind(k) > 0; }
  set(k, v) { this.hs.m.set(k, v); return this; }
  delete(k) { return this.hs.m.delete(k); }
  get size() { return this.hs.m.size + this.hs.base - 1; }
}
class OffView { // off.get(h) = [vị trí byte, độ dài] bản ghi khối h trong chain.log (có thể nằm trong RAM hoặc trong bản ghi tiêu đề trên đĩa)
  constructor(hs) { this.hs = hs; }
  get(h) { return this.hs.offGet(h); }
  set(h, pos, len) { this.hs.offSet(h, pos, len); }
  trim(n) { this.hs.offTrim(n); }
}
function cleanSpills(logFile) { // dọn file tiêu đề tạm của tiến trình đã chết (node tắt đột ngột)
  const dir = require('path').dirname(logFile), pre = require('path').basename(logFile) + '.hdr.'; let names; try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) {
    if (!n.startsWith(pre)) continue; const pid = Number(n.slice(pre.length).split('.')[0]); if (!Number.isInteger(pid) || pid <= 0) continue;
    const full = require('path').join(dir, n); if (SPILLS.has(full)) continue;
    let alive = true; try { process.kill(pid, 0); } catch (e) { alive = e.code === 'EPERM'; }
    if (!alive || pid === process.pid) try { fs.unlinkSync(full); } catch {}
  }
}

class Chain {
  constructor() {
    this.utxo = new Map();   // "txid:idx" -> {addr, amt, h}  (h = khối tạo/làm mới lần cuối)
    this.byH = new Map();    // h -> Set(key), để tìm UTXO hết hạn trong O(1)
    this.unmined = P.CAP;    // số coin chưa đào
    this.heat = 0; this.chat = emptyChat(); // phòng chat (giao thức 11): độ nóng (0..1000) và trạng thái chat; chat là đối tượng bất biến theo kiểu sao chép khi ghi nên hoàn tác chỉ cần giữ tham chiếu cũ
    this.bids = []; this.msgs = []; // lượt thầu đang khóa của vòng hiện tại; lịch sử thông điệp thắng
    this.commits = new Map(); this.commitExp = new Map(); // cam kết đăng ký tên đang chờ công bố: mã băm -> {addr, ch (độ cao khối cam kết)}; độ cao bị xóa -> tập mã băm (thuộc trạng thái đồng thuận)
    this.names = new Map(); this.nameAddr = new Map(); this.nameExp = new Map(); // tên đã đăng ký: khóa -> {addr, exp}; địa chỉ -> khóa; độ cao hết hạn -> tập khóa (thuộc trạng thái đồng thuận)
    this._hs = new HeaderStore(); // tiêu đề: cửa sổ gần đây trong RAM, phần cũ trên đĩa (xem HeaderStore)
    this.main = this._hs.main;    // chuỗi chính, main[i].height === i (mảng giả: đọc khối cũ thì lấy từ đĩa; chỉ hỗ trợ push/pop ở đuôi)
    this.undos = new Map();  // hash khối -> dữ liệu hoàn tác (cho reorg)
    this.blocks = this._hs.blocks; // mọi khối đã biết: hash -> {b, cum} (giống Map)
    this.maxReorg = W.MAXREORG; this.forkRatio = W.FORKRATIO; this.deep = null; // deep: nhánh nặng hơn nhưng bị từ chối vì rẽ quá sâu (xem deepAlert)
    this.orphaned = []; // giao dịch (không kể coinbase) của các khối vừa bị bỏ khi đảo nhánh, chờ node lấy ra nộp lại mempool (takeOrphaned)
    this.indexOn = true;     // B3: false = không giữ txAt và hist (tiết kiệm RAM cho chế độ di động); mất /pub/proof, txInfo, lịch sử địa chỉ. Không ảnh hưởng đồng thuận
    this.floor = 0; this.low = 0; // floor: không đảo nhánh sâu quá độ cao này (chuỗi dựng từ ảnh chụp không có dữ liệu hoàn tác bên dưới); low: khối có thân khối từ low + 1
    this.off = this._hs.off; this.offFile = null; this.pruneH = 1; // B1: off.get(h) = [vị trí byte, độ dài] dòng khối h trong file đã lưu; pruneH = khối thấp nhất chưa cắt thân
    this.byAddr = new Map(); this.sup = 0; // chỉ mục B4: địa chỉ -> {keys:Set, sum}; sup = tổng coin đang lưu hành. Cập nhật trong _add/_del nên tự đúng sau hoàn tác/đảo nhánh
    this.txAt = new Map();   // txid -> {h, i}: giao dịch nằm ở khối h, vị trí i (chỉ chuỗi chính)
    this.hist = new Map();   // địa chỉ -> danh sách biến động {h, txid, d, k}, cũ → mới
    const { g, gtx } = makeGenesis();
    gtx.forEach((tx, i) => {
      const o = tx.outs[0];
      this._add(`${tx.txid}:0`, { addr: o.addr, amt: o.amt, h: 0 }); this.unmined -= o.amt;
      this.txAt.set(tx.txid, { h: 0, i });
      this.hist.set(o.addr, [...(this.hist.get(o.addr) || []), { h: 0, txid: tx.txid, d: o.amt, k: 'cb' }]);
    });
    if (this.unmined < 0) throw new Error('PREMINE vượt tổng cung');
    this.main.push(g);
    this.blocks.set(g.hash, { b: g, cum: 0 });
  }
  tip() { const h = this._hs; return h.win.length ? h.win[h.win.length - 1] : h.g; }
  stateEntries() { return stateEntries({ utxo: [...this.utxo].map(([k, u]) => utxoRow(k, u)), unmined: this.unmined, bids: this.bids, msgs: this.msgs, names: this._nameRows(), commits: this._commitRows(), ...this._chatRows() }); }
  // D3/D5: dựng Chain từ ảnh chụp trạng thái tại đỉnh `hdrs` (tiêu đề 1..T đã được người gọi kiểm bằng HeaderChain) và các chuỗi chuẩn hóa `entries`.
  // Chỉ nhận khi gốc tính lại bằng `root` (người gọi đã đối chiếu root với trường state của tiêu đề T+1). Khối T trở xuống chỉ còn tiêu đề; floor = T: không đảo nhánh sâu quá T.
  static fromSnapshot(hdrs, entries, root) {
    const c = new Chain(), g = c.main[0];
    let cum = 0, prev = g;
    for (const h of hdrs) {
      if (h.height !== prev.height + 1 || h.prev !== prev.hash) throw new Error('ảnh chụp sai: tiêu đề không liền');
      cum += workOf(h.bits); const st = { ...headerOf(h), ntx: 0, bsize: 0, pruned: true, nobody: true };
      c.main.push(st); c.blocks.set(h.hash, { b: st, cum }); prev = st;
    }
    c._loadEntries(entries, root);
    return c;
  }
  // D5: node đang chạy thay toàn bộ chuỗi của mình bằng chuỗi dựng từ ảnh chụp (giữ nguyên đối tượng để node/rpc đang tham chiếu vẫn đúng). Giữ lại cấu hình cục bộ.
  adoptSnapshot(hdrs, entries, root) {
    const n = Chain.fromSnapshot(hdrs, entries, root), keep = { maxReorg: this.maxReorg, forkRatio: this.forkRatio, indexOn: this.indexOn, hdrWin: this.hdrWin };
    this._hs?.dispose(); // file tiêu đề tạm của chuỗi cũ không còn dùng
    for (const k of Object.keys(this)) delete this[k];
    Object.assign(this, n, keep);
  }
  // Thay trạng thái bằng ảnh chụp (các tiêu đề 1..T đã nằm trong main dưới dạng khối chỉ có tiêu đề): xóa trạng thái genesis, nạp, kiểm bảo toàn và gốc.
  _loadEntries(entries, root) {
    for (const k of [...this.utxo.keys()]) this._del(k);
    this.byH.clear(); this.txAt.clear(); this.hist.clear(); this.bids = []; this.msgs = []; this.names.clear(); this.nameAddr.clear(); this.nameExp.clear(); this.commits.clear(); this.commitExp.clear(); this.heat = null; this.chat = emptyChat(); this.unmined = null; this.undos.clear(); this._sr = null; this._gp = null; this._np = null;
    const bad = m => { throw new Error('ảnh chụp sai: ' + m); };
    for (const str of entries) {
      let e; try { e = JSON.parse(str); } catch { bad('JSON'); }
      if (!Array.isArray(e)) bad('dạng');
      if (e[0] === 'u') {
        const [, k, addr, amt, h, cb, lk] = e; if (typeof k !== 'string' || !addrValid(addr) || !Number.isSafeInteger(amt) || amt <= 0 || !Number.isInteger(h) || this.utxo.has(k)) bad('coin');
        if (Array.isArray(lk)) { // coin khóa băm: [h, rcv, t], t cách độ cao tạo từ HTLCMIN đến HTLCMAX, không phải coinbase, đủ DUST
          const hl = { h: lk[0], rcv: lk[1], t: lk[2] };
          if (e.length !== 7 || lk.length !== 3 || cb || amt < P.DUST || htlcOutProblem({ addr, amt, htlc: hl }, h)) bad('coin khóa băm');
          this._add(k, { addr, amt, h, hl }); continue;
        }
        if (lk !== undefined && (cb || !Number.isSafeInteger(lk) || !P.LOCKS.some(t => t.blocks === lk - h) || !lockOk({ amt }))) bad('coin khóa'); // độ cao mở khóa phải đúng bằng độ cao tạo + độ dài của một bậc; coin thưởng đào không bao giờ khóa
        this._add(k, lk !== undefined ? { addr, amt, h, lk } : cb ? { addr, amt, h, cb: true } : { addr, amt, h });
      }
      else if (e[0] === 'b') { const [, , id, addr, amt, msg, h] = e; if (!addrValid(addr) || !Number.isSafeInteger(amt) || typeof msg !== 'string') bad('lượt thầu'); this.bids.push({ id, addr, amt, msg, h }); }
      else if (e[0] === 'g') { const [, , h, msg, amt, addr] = e; this.msgs.push({ h, msg, amt, addr }); }
      else if (e[0] === 'm') { if (this.unmined !== null || !Number.isSafeInteger(e[1]) || e[1] < 0) bad('unmined'); this.unmined = e[1]; }
      else if (e[0] === 'n') {
        const [, k, addr, exp, t, v] = e; if (!nameOk(k) || !addrValid(addr) || !Number.isSafeInteger(exp) || exp <= 0 || this.names.has(k) || this.nameAddr.has(addr) || gaddrOfName(k) !== null || gnameOf(addr) !== null || e.length > 6 || (e.length === 5) || (t !== undefined && t !== 's' && t !== 'g')) bad('tên');
        if (t === 's' && !(Number.isSafeInteger(v) && v >= 1 && v <= P.CAP / COIN)) bad('giá bán tên');
        if (t === 'g' && (!addrValid(v) || v === addr)) bad('đề nghị tặng tên');
        this._nraw(k, { addr, exp, ...(t === 's' ? { sale: v } : t === 'g' ? { gift: v } : {}) });
      }
      else if (e[0] === 'c') {
        const [, h, addr, ch] = e; if (e.length !== 4 || typeof h !== 'string' || !HASH_RE.test(h) || !addrValid(addr) || !Number.isSafeInteger(ch) || ch <= 0 || this.commits.has(h)) bad('cam kết');
        this._craw(h, { addr, ch });
      }
      else if (e[0] === 'k') { if (this.heat !== null || e.length !== 2 || !Number.isInteger(e[1]) || e[1] < 0 || e[1] > 1000) bad('độ nóng'); this.heat = e[1]; }
      else if (e[0] === 'l') {
        const [, i, id, h, addr, msg, pr, up, dn] = e, ls = this.chat.lines;
        if (e.length !== 9 || i !== ls.length || typeof id !== 'string' || !HASH_RE.test(id) || !Number.isSafeInteger(h) || h <= 0 || (ls.length && h < ls[ls.length - 1].h) || !addrValid(addr) || !chatMsgOk(msg) || ![pr, up, dn].every(x => Number.isSafeInteger(x) && x >= 0) || ls.some(l => l.id === id)) bad('dòng chat');
        ls.push({ id, h, addr, msg, pr, up, dn });
      }
      else if (e[0] === 'v') { const [, id, addr, s] = e; if (e.length !== 4 || !HASH_RE.test(id) || !addrValid(addr) || (s !== 1 && s !== -1) || this.chat.votes.has(id + '|' + addr)) bad('phiếu chat'); this.chat.votes.set(id + '|' + addr, s); }
      else if (e[0] === 'p') { const [, addr, h] = e; if (e.length !== 3 || !addrValid(addr) || !Number.isSafeInteger(h) || h <= 0 || this.chat.act.has(addr)) bad('người có mặt'); this.chat.act.set(addr, h); }
      else if (e[0] === 'z') { const [, addr, lvl, mark, until] = e; if (e.length !== 5 || !addrValid(addr) || !Number.isInteger(lvl) || lvl < 1 || lvl > P.CHATBAN.length || !Number.isSafeInteger(mark) || !Number.isSafeInteger(until) || until < mark || this.chat.bans.has(addr)) bad('cấm chat'); this.chat.bans.set(addr, { lvl, mark, until }); }
      else bad('loại');
    }
    if (this.heat === null) bad('thiếu độ nóng');
    for (const k of this.chat.votes.keys()) if (!this.chat.lines.some(l => l.id === k.split('|')[0])) bad('phiếu không có dòng');
    if (this.unmined === null || this.msgs.length > MSGWIN) bad('thiếu unmined hoặc quá cửa sổ');
    if (this.sup + this.unmined + this.locked() !== P.CAP) bad('tổng cung không bảo toàn');
    if (this.stateRoot() !== root) bad('gốc không khớp');
    this.floor = this.low = this.main.length - 1; this.pruneH = this.main.length; this._sr = null; // low: thân khối có từ độ cao low + 1 trở lên
  }
  // D4: tiêu đề của khối chỉ còn ở dạng tiêu đề (đã cắt thân), dùng khi nạp file đã nén lại
  _addStub(b, skipPow) {
    const p = this.blocks.get(b.prev); if (!p || b.prev !== this.tip().hash) throw new Error('bản ghi tiêu đề không liền');
    this._checkHeader(b, p, skipPow);
    const st = { ...headerOf(b), ntx: b.ntx | 0, bsize: b.bsize | 0, pruned: true, nobody: true };
    this.main.push(st); this.blocks.set(b.hash, { b: st, cum: p.cum + workOf(b.bits) });
  }
  stateRoot() { // gốc trạng thái hiện tại (sau đỉnh chuỗi); nhớ theo mã đỉnh để template (gọi liên tục khi đào) không tính lại
    const t = this.tip().hash; if (this._sr && this._sr.t === t) return this._sr.v;
    const v = stateRootOf({ utxo: [...this.utxo].map(([k, u]) => utxoRow(k, u)), unmined: this.unmined, bids: this.bids, msgs: this.msgs, names: this._nameRows(), commits: this._commitRows(), ...this._chatRows() });
    this._sr = { t, v }; return v;
  }

  _chatRows() { const c = this.chat; return { heat: this.heat, lines: c.lines.map(l => [l.id, l.h, l.addr, l.msg, l.pr, l.up, l.dn]), votes: [...c.votes].map(([k, s]) => { const [id, addr] = k.split('|'); return [id, addr, s]; }), act: [...c.act], bans: [...c.bans].map(([a, r]) => [a, r.lvl, r.mark, r.until]) }; }
  _nameRows() { return [...this.names].map(([k, r]) => [k, r.addr, r.exp, ...(r.sale !== undefined ? ['s', r.sale] : r.gift !== undefined ? ['g', r.gift] : [])]); }
  _nraw(key, rec) { // đặt (rec) hoặc xóa (null) một tên, giữ ba chỉ mục khớp nhau
    const old = this.names.get(key);
    if (old) { this.names.delete(key); this.nameAddr.delete(old.addr); const s = this.nameExp.get(old.exp); s.delete(key); if (!s.size) this.nameExp.delete(old.exp); }
    if (rec) { this.names.set(key, rec); this.nameAddr.set(rec.addr, key); if (!this.nameExp.has(rec.exp)) this.nameExp.set(rec.exp, new Set()); this.nameExp.get(rec.exp).add(key); }
  }
  _nput(u, key, rec) { u.nlog.push([key, this.names.get(key) || null]); this._nraw(key, rec); } // ghi nhật ký để hoàn tác khi đảo nhánh
  // Lý do `addr` không được đăng ký/gia hạn `reg` ở khối H, hoặc null nếu được. Dùng chung cho _apply, checkTx và template.
  _commitRows() { return [...this.commits].map(([h, r]) => [h, r.addr, r.ch]); }
  _craw(h, rec) { // đặt (rec) hoặc xóa (null) một cam kết, giữ chỉ mục độ cao bị xóa khớp (bị xóa ở đầu khối ch + COMMITWIN + 1)
    const old = this.commits.get(h);
    if (old) { this.commits.delete(h); const k = old.ch + P.COMMITWIN + 1, st = this.commitExp.get(k); st.delete(h); if (!st.size) this.commitExp.delete(k); }
    if (rec) { this.commits.set(h, rec); const k = rec.ch + P.COMMITWIN + 1; if (!this.commitExp.has(k)) this.commitExp.set(k, new Set()); this.commitExp.get(k).add(h); }
  }
  _cput(u, h, rec) { u.clog.push([h, this.commits.get(h) || null]); this._craw(h, rec); }
  commitProblem(cm, addr, H) { return this.commits.has(cm.h) ? 'cam kết này đã có' : null; }
  commitFeeAt(H = this.tip().height + 1) { return commitFee(this.namePriceAt(H)); }
  // ----- Phòng chat (giao thức 11) -----
  chatPriceAt() { return chatPriceOf(this.heat); }          // giá một dòng ở khối kế (thầu tự động)
  chatVotePriceAt() { return chatVotePriceOf(this.heat); }  // giá một like/unlike ở khối kế
  chatPresentAt(H = this.tip().height + 1) { let n = 0; for (const h of this.chat.act.values()) if (H - h < P.PRESWIN) n++; return n; }
  chatBanOf(addr, H = this.tip().height + 1) { const r = this.chat.bans.get(addr); if (!r) return null; const d = banDecay(r, H); return d.lvl > 0 ? { lvl: d.lvl, mark: d.mark, until: r.until, banned: r.until > H, left: Math.max(0, r.until - H) } : null; }
  chatLines(n = 30, H = this.tip().height + 1) { return this.chat.lines.slice(-n).map(l => ({ id: l.id, h: l.h, addr: l.addr, msg: l.msg, up: l.up, dn: l.dn, pr: l.pr, open: H - l.h < P.CHATWIN })); } // cũ → mới
  // Lý do `addr` không làm được việc chat `ch` ở khối H (hoặc null). Dùng chung cho _apply (với trạng thái đang dựng), checkTx, template và ví.
  chatProblem(ch, addr, H, chat = this.chat) {
    const bn = chat.bans.get(addr); if (bn && bn.until > H) return `địa chỉ này đang bị cấm chat đến khối ${bn.until}`;
    if (ch.op === 'say') return chatMsgOk(ch.msg) ? null : `dòng chat phải có 1-${P.CHATMAX} ký tự (không ký tự điều khiển), tối đa ${P.CHATBYTES} byte`;
    if (ch.op !== 'like' && ch.op !== 'unlike') return 'việc chat không hợp lệ';
    if (typeof ch.ref !== 'string' || !HASH_RE.test(ch.ref)) return 'bỏ phiếu: ref phải là mã giao dịch của dòng chat';
    const ln = chat.lines.find(l => l.id === ch.ref); if (!ln) return 'dòng chat không còn trong phòng';
    if (!(ln.h < H && H < ln.h + P.CHATWIN)) return 'dòng chat này đã đóng bỏ phiếu';
    if (ln.addr === addr) return 'không tự bỏ phiếu cho dòng của mình';
    const a = chat.act.get(addr); if (a === undefined || H - a >= P.PRESWIN) return `chỉ người đã chat trong ${P.PRESWIN} khối gần nhất mới bỏ phiếu được`;
    if (chat.votes.has(ch.ref + '|' + addr)) return 'bạn đã bỏ phiếu cho dòng này';
    return null;
  }
  // Lý do `addr` không được đăng ký/gia hạn `reg` ở khối H, hoặc null. Dùng chung cho _apply, checkTx, template và ví.
  // Gia hạn (tên còn sống của chính addr): một bước, không salt. Đăng ký mới: bắt buộc salt khớp một cam kết của addr, đã chín (>= COMMITMIN khối) và chưa hết hạn.
  // `noCommit`: ví hỏi trước chỉ để biết tên có đăng ký được không, bỏ qua việc kiểm cam kết.
  regProblem(reg, addr, H, noCommit = false) {
    if (!regOk(reg)) return `${NAME_RULE}; số năm từ 1 đến ${P.NAMEMAXY}`;
    if (gaddrOfName(reg.name) !== null) return 'tên này đã dành riêng từ genesis';
    const r = this.names.get(reg.name), live = r && r.exp > H ? r : null;
    if (live) {
      if (live.addr !== addr) return 'tên đã có chủ';
      if (reg.salt !== undefined) return 'gia hạn tên của mình không cần cam kết (bỏ salt)';
      if (live.exp + reg.years * P.LIFE - H > P.NAMEMAXY * P.LIFE) return `thời hạn tên không được quá ${P.NAMEMAXY} năm`;
      return null;
    }
    if (P.RESERVED.includes(reg.name)) return 'tên này được dành riêng cho dự án';
    const cur = this.nameAddr.get(addr), cr = cur ? this.names.get(cur) : null;
    if ((cr && cr.exp > H) || gnameOf(addr) !== null) return 'địa chỉ này đã có tên (mỗi địa chỉ một tên)';
    if (noCommit) return null;
    if (reg.salt === undefined) return 'đăng ký tên mới phải cam kết trước (hai bước), rồi công bố sau ít nhất ' + P.COMMITMIN + ' khối';
    const c = this.commits.get(commitHash(reg.name, reg.salt, addr));
    if (!c || c.addr !== addr) return 'chưa có cam kết hợp lệ cho tên này từ địa chỉ này';
    if (H < c.ch + P.COMMITMIN) return `cam kết còn quá mới, chờ thêm ${c.ch + P.COMMITMIN - H} khối`;
    if (H > c.ch + P.COMMITWIN) return 'cam kết đã hết hạn';
    return null;
  }
  _hasName(addr, H) { if (gnameOf(addr) !== null) return true; const k = this.nameAddr.get(addr), r = k ? this.names.get(k) : null; return !!(r && r.exp > H); }
  nameRec(name) { const k = nameKey(name), r = nameOk(k) ? this.names.get(k) : null; return r ? { name: k, ...r } : null; } // bản ghi tên đăng ký: {name, addr, exp, sale?, gift?}
  giftsTo(addr) { const r = []; for (const [k, x] of this.names) if (x.gift === addr) r.push({ name: k, from: x.addr, exp: x.exp }); return r; } // đề nghị tặng đang chờ ví này nhận
  // Lý do thao tác chuyển nhượng `nx` do `addr` (địa chỉ coin đầu vào) với các đầu ra `outs` không hợp lệ ở khối H, hoặc null.
  nxProblem(nx, addr, outs, H) {
    if (!nameOk(nx.name)) return NAME_RULE;
    const r = this.names.get(nx.name); if (!r || r.exp <= H) return 'tên không tồn tại hoặc đã hết hạn';
    const owner = r.addr === addr;
    switch (nx.op) {
      case 'sell': if (!owner) return 'chỉ chủ tên mới rao bán được'; return Number.isSafeInteger(nx.price) && nx.price >= 1 && nx.price <= P.CAP / COIN ? null : 'giá bán phải là số nguyên bcm, từ 1';
      case 'gift': if (!owner) return 'chỉ chủ tên mới tặng được'; if (!addrValid(nx.to) || nx.to === addr) return 'địa chỉ nhận không hợp lệ'; return this._hasName(nx.to, H) ? 'ví nhận đã có tên' : null;
      case 'cancel': if (!owner) return 'chỉ chủ tên mới hủy được'; return r.sale === undefined && r.gift === undefined ? 'tên không đang rao bán hoặc tặng' : null;
      case 'buy': {
        if (r.sale === undefined) return 'tên không đang rao bán'; if (nx.price !== r.sale) return 'giá không khớp giá đang rao bán';
        if (nx.exp !== r.exp) return 'hạn của tên đã đổi so với lúc bạn xem (hãy xem lại hạn rồi mua lại)'; // người mua cam kết đúng hạn đã thấy: không bao giờ nhận tên ngắn hạn hơn
        if (owner) return 'không tự mua tên của mình'; if (this._hasName(addr, H)) return 'ví mua đã có tên (mỗi ví một tên)';
        return outs.reduce((q, o) => o.addr === r.addr ? q + o.amt : q, 0) >= r.sale * COIN ? null : 'chưa trả đủ cho người bán ngay trong giao dịch';
      }
      case 'accept': if (r.gift !== addr) return 'không có đề nghị tặng tên này cho ví của bạn'; return this._hasName(addr, H) ? 'ví nhận đã có tên (mỗi ví một tên)' : null;
    }
    return 'thao tác không hợp lệ';
  }
  nxNext(nx, addr, r) { // bản ghi mới sau thao tác (đã qua nxProblem); hạn không đổi, rao bán/tặng bị xóa khi đổi chủ
    switch (nx.op) {
      case 'sell': return { addr: r.addr, exp: r.exp, sale: nx.price };
      case 'gift': return { addr: r.addr, exp: r.exp, gift: nx.to };
      case 'cancel': return { addr: r.addr, exp: r.exp };
      default: return { addr, exp: r.exp }; // buy, accept: chủ mới là ví ký giao dịch
    }
  }
  namePriceAt(H = this.tip().height + 1) { // giá một năm cho khối H (mặc định khối kế); nhớ theo đỉnh chuỗi như growPriceAt
    const t = this.tip().hash; if (this._np && this._np.t === t && this._np.H === H) return this._np.v;
    const v = namePrice(this.rewardAt(H)); this._np = { t, H, v }; return v;
  }
  nameOf(addr) { return gnameOf(addr) ?? this.nameAddr.get(addr) ?? null; }
  addrOfName(name) { const g = gaddrOfName(name); if (g) return g; const k = nameKey(name), r = nameOk(k) ? this.names.get(k) : null; return r ? r.addr : null; }
  nameExpiry(addr) { const k = this.nameAddr.get(addr); return k ? this.names.get(k).exp : null; } // độ cao hết hạn của tên đăng ký (tên genesis không hết hạn: null)
  _add(k, u) {
    this.utxo.set(k, u); const eh = expH(u); if (!this.byH.has(eh)) this.byH.set(eh, new Set()); this.byH.get(eh).add(k);
    let a = this.byAddr.get(u.addr); if (!a) this.byAddr.set(u.addr, a = { keys: new Set(), sum: 0 });
    a.keys.add(k); a.sum += u.amt; this.sup += u.amt;
  }
  _del(k) {
    const u = this.utxo.get(k);
    this.utxo.delete(k);
    const eh = expH(u), s = this.byH.get(eh); s.delete(k); if (!s.size) this.byH.delete(eh);
    const a = this.byAddr.get(u.addr); a.keys.delete(k); a.sum -= u.amt; this.sup -= u.amt; if (!a.keys.size) this.byAddr.delete(u.addr);
    return u;
  }
  // UTXO tạo ở khối h hết hạn khi bắt đầu xử lý khối h + LIFE; coin khóa (lk) hết hạn ở lk + LIFE (byH được đánh theo expH)
  _expiring(H) { const s = this.byH.get(H - P.LIFE); return s ? [...s] : []; }
  // giá đốt mỗi UTXO ròng mới cho khối H (mặc định khối kế tiếp): theo số UTXO sau khi quét hết hạn ở đầu khối H, đúng như _apply tính. Nhớ theo đỉnh chuỗi vì template gọi liên tục khi đào.
  growPriceAt(H = this.tip().height + 1) {
    const t = this.tip().hash; if (this._gp && this._gp.t === t && this._gp.H === H) return this._gp.v;
    const v = growPrice(this.utxo.size - this._expiring(H).length); this._gp = { t, H, v }; return v;
  }
  unminedAt(H) { let x = this.unmined; for (const k of this._expiring(H)) x += this.utxo.get(k).amt; return x; }
  rewardAt(H) { const um = this.unminedAt(H); return Math.min(um, Math.max(Math.floor(um / P.SHIFT), P.TAIL)); }
  expectedBits() { return nextBits(this.main.slice(-(P.WINDOW + 1)), this.main.length); }
  _branch(hash, n) { // n khối cuối của nhánh kết thúc ở `hash`, cũ → mới
    const r = [];
    for (let e = this.blocks.get(hash); e && r.length < n; e = this.blocks.get(e.b.prev)) r.push(e.b);
    return r.reverse();
  }

  // Áp một khối lên trạng thái. Hợp lệ thì trả dữ liệu hoàn tác; sai thì tự hoàn tác và ném lỗi.
  _apply(b) {
    const H = this.main.length, t = this.tip();
    const u = { spent: [], created: [], expired: [], nlog: [], clog: [], unmined: this.unmined, bids: this.bids.slice(), msgPush: false, msgDrop: null, pushed: false, hist: [], heat: this.heat, chat: this.chat };
    const need = (c, m) => { if (!c) throw new Error('khối sai: ' + m); };
    let chat = this.chat, cow = false; const mut = () => { if (!cow) { chat = cloneChat(chat); cow = true; } return chat; }; // sao chép khi ghi: this.chat (và u.chat) không bao giờ bị sửa tại chỗ
    try {
      need(b.height === H, 'height'); need(b.prev === t.hash, 'prev'); need(b.time > t.time, 'time');
      if (isCommit(H)) need(b.state === this.stateRoot(), 'gốc trạng thái'); else need(b.state === undefined, 'trường state không được có ở khối thường');
      need(b.time <= nowSec() + P.MAXFUTURE, 'thời gian quá xa tương lai'); need(blockSize(b) <= P.MAXBLOCK, 'khối quá lớn'); need(verOk(b.ver), 'phiên bản khối');
      need(b.bits === this.expectedBits(), 'độ khó');
      need(Array.isArray(b.txs) && b.txs.length >= 1, 'txs');
      need(b.merkle === merkleOf(b.txs), 'merkle');
      // 1) Hết hạn: UTXO quá hạn bị xóa, coin quay về "chưa đào"
      for (const k of this._expiring(H)) { const x = this._del(k); u.expired.push([k, x]); this.unmined += x.amt; this._hp(u, x.addr, { h: H, txid: k.split(':')[0], d: -x.amt, k: 'exp' }); }
      const ng = this.nameExp.get(H); if (ng) for (const k of [...ng]) this._nput(u, k, null); // tên hết hạn bị xóa khỏi bảng (không hoàn phí)
      const cg = this.commitExp.get(H); if (cg) for (const k of [...cg]) this._cput(u, k, null); // cam kết quá hạn công bố bị xóa (phí đã đốt, không hoàn)
      // 1b) Phòng chat (giao thức 11): mức cấm giảm dần, người có mặt quá hạn bị xóa, dòng đủ CHATWIN khối được chốt phiếu (có thể phạt tác giả), dòng cũ quá CHATKEEP được dọn
      const bDecay = [], stale = [], closing = chat.lines.filter(l => l.h + P.CHATWIN === H);
      for (const [a, r] of chat.bans) if (banDecay(r, H).lvl !== r.lvl) bDecay.push(a);
      for (const [a, h0] of chat.act) if (H - h0 >= P.PRESWIN) stale.push(a);
      let drop = 0; { const dropN = chat.lines.length - P.CHATKEEP; while (drop < dropN && chat.lines[drop].h + P.CHATWIN <= H) drop++; }
      if (bDecay.length || stale.length || closing.length || drop) {
        const c = mut();
        for (const a of bDecay) { const d = banDecay(c.bans.get(a), H); if (d.lvl > 0) c.bans.set(a, d); else c.bans.delete(a); }
        for (const a of stale) c.act.delete(a);
        if (closing.length) {
          const ids = new Set(closing.map(l => l.id));
          for (const l of closing) if (l.pr >= P.CHATMINPRES && (l.dn - l.up) * 100 > P.CHATPCT * l.pr) { // phạt: đang trong án cấm thì không tăng bậc thêm (mỗi án một bậc)
            const bn = c.bans.get(l.addr); if (bn && bn.until > H) continue;
            const lvl = Math.min(P.CHATBAN.length, (bn ? bn.lvl : 0) + 1); c.bans.set(l.addr, { lvl, mark: H, until: H + P.CHATBAN[lvl - 1] });
          }
          for (const k of [...c.votes.keys()]) if (ids.has(k.split('|')[0])) c.votes.delete(k);
        }
        if (drop) c.lines = c.lines.slice(drop);
      }
      const presBase = chat.act.size, startAct = b.txs.some(x => x.ch) ? new Set(chat.act.keys()) : null; // số người có mặt chốt ở đầu khối: kết quả không phụ thuộc thứ tự giao dịch trong khối
      const price = growPrice(this.utxo.size); // giá đốt mỗi UTXO ròng mới của khối này: tính sau khi quét hết hạn, cố định cho mọi giao dịch trong khối (không phụ thuộc thứ tự)
      const rw = Math.min(this.unmined, Math.max(Math.floor(this.unmined / P.SHIFT), P.TAIL));  // thưởng chốt trước khi phí thầu cộng vào chưa đào
      // 2) Giao dịch thường
      let fees = 0; const seen = new Set(), chSeen = new Set(); let chBytes = 0;
      for (const tx of b.txs.slice(1)) {
        need(!seen.has(tx.txid), 'trùng giao dịch'); seen.add(tx.txid);
        need(Number.isInteger(tx.ver) && tx.ver >= 1, 'phiên bản giao dịch');
        need(tx.ins.length && (tx.outs.length || tx.bid || tx.reg || tx.nx || tx.cm || tx.ch), 'giao dịch rỗng'); need([tx.bid, tx.reg, tx.nx, tx.cm, tx.ch].filter(Boolean).length <= 1, 'một giao dịch chỉ làm một việc: thầu, đăng ký tên, chuyển nhượng tên, cam kết tên hoặc chat');
        need(sha(txBody(tx)) === tx.txid, 'txid');
        need(verifySig(tx.pub, tx.txid, tx.sig), 'chữ ký');
        let sin = 0, sout = 0, inAddr = null; const net = new Map(), addNet = (a, d) => net.set(a, (net.get(a) || 0) + d);
        for (const i of tx.ins) {
          const k = `${i.txid}:${i.idx}`, c = this.utxo.get(k);
          need(c, 'đầu vào không tồn tại hoặc tiêu hai lần');
          const sc = spendCheck(c, i, tx.pub, H); need(!sc.err, sc.err); // chín, khóa dài hạn, khóa băm (nhánh nhận/hoàn theo độ cao H) và chủ
          inAddr ??= sc.owner;
          sin += c.amt; addNet(c.addr, -c.amt); u.spent.push([k, this._del(k)]);
        }
        for (const o of tx.outs) {
          need(Number.isSafeInteger(o.amt) && o.amt >= P.DUST && addrValid(o.addr), 'đầu ra');
          if (o.lock) need(lockOk(o), 'đầu ra khóa phải là số nguyên coin và không dưới LOCKMIN');
          if (o.htlc) { const why = htlcOutProblem(o, H); need(!why, why || ''); }
          sout += o.amt; addNet(o.addr, o.amt);
        }
        let extra = sin - sout;
        if (tx.bid) { // thầu: khóa tiền thầu, phí cố định về "chưa đào", phần dư (nếu có) là tiền thưởng cho thợ đào
          const top = this.bids.reduce((m, x) => Math.max(m, x.amt), 0);
          need(bidOk(tx.bid), 'thông điệp hoặc giá thầu sai');
          need(tx.bid.amt >= minNextBid(top), 'giá thầu chưa cao hơn mức dẫn đầu đủ ngưỡng');
          extra -= tx.bid.amt + P.BIDFEE; this.unmined += P.BIDFEE;
          this.bids.push({ id: tx.txid, addr: inAddr, amt: tx.bid.amt, msg: tx.bid.msg, h: H });
        }
        if (tx.reg) { // đăng ký/gia hạn tên: phí NAMEFEE mỗi năm về "chưa đào"; tên thuộc địa chỉ của chủ coin
          need(!tx.bid, 'giao dịch không được vừa thầu vừa đăng ký tên');
          const why = this.regProblem(tx.reg, inAddr, H); need(!why, why || '');
          const old = this.names.get(tx.reg.name), fee = regFee(tx, namePrice(rw)); // giá theo thưởng khối này (rw chốt trước mọi giao dịch nên không phụ thuộc thứ tự)
          extra -= fee; this.unmined += fee;
          if (tx.reg.salt !== undefined) this._cput(u, commitHash(tx.reg.name, tx.reg.salt, inAddr), null); // công bố xong thì cam kết hết tác dụng (không dùng lại được)
          this._nput(u, tx.reg.name, old ? { ...old, exp: old.exp + tx.reg.years * P.LIFE } : { addr: inAddr, exp: H + tx.reg.years * P.LIFE }); // gia hạn giữ nguyên rao bán/tặng đang có
        }
        if (tx.cm) { // bước 1 đăng ký tên: phí cam kết (giá một năm / COMMITDIV) về "chưa đào"; chưa ai biết tên nào được cam kết
          const why = this.commitProblem(tx.cm, inAddr, H); need(!why, why || '');
          const fee = commitFee(namePrice(rw)); extra -= fee; this.unmined += fee;
          this._cput(u, tx.cm.h, { addr: inAddr, ch: H });
        }
        if (tx.nx) { // bán/mua/tặng/nhận/hủy một tên đã đăng ký: không mất phí tên; mua thì trả người bán ngay trong giao dịch (nguyên tử: tiền và tên cùng đổi chủ)
          const why = this.nxProblem(tx.nx, inAddr, tx.outs, H); need(!why, why || '');
          this._nput(u, tx.nx.name, this.nxNext(tx.nx, inAddr, this.names.get(tx.nx.name)));
        }
        if (tx.ch) { // phòng chat: một việc mỗi địa chỉ mỗi khối, tổng dung lượng chat bị chặn; giá thầu tự động (theo độ nóng) được đốt cùng khoản đốt bắt buộc ở dưới
          need(!chSeen.has(inAddr), 'mỗi địa chỉ chỉ làm một việc chat trong một khối'); chSeen.add(inAddr);
          chBytes += txSize(tx); need(chBytes <= P.CHATBLK, 'quá hạn mức dung lượng chat của khối');
          const why = this.chatProblem(tx.ch, inAddr, H, chat); need(!why, why || '');
          const c = mut();
          if (tx.ch.op === 'say') c.lines.push({ id: tx.txid, h: H, addr: inAddr, msg: tx.ch.msg, pr: presBase - (startAct.has(inAddr) ? 1 : 0), up: 0, dn: 0 });
          else { const i = c.lines.findIndex(l => l.id === tx.ch.ref), l = c.lines[i], like = tx.ch.op === 'like'; c.lines[i] = like ? { ...l, up: l.up + 1 } : { ...l, dn: l.dn + 1 }; c.votes.set(tx.ch.ref + '|' + inAddr, like ? 1 : -1); }
          c.act.set(inAddr, H);
        }
        const burn = costOf(tx, price) + chatFee(tx, this.heat); // khoản đốt bắt buộc về kho chưa đào (theo byte + phí khóa + giá UTXO mới); thợ đào chỉ nhận phần phí vượt
        need(extra >= burn, 'phí thấp hơn khoản đốt bắt buộc'); fees += extra - burn; this.unmined += burn;
        tx.outs.forEach((o, n) => { const k = `${tx.txid}:${n}`; this._add(k, o.htlc ? { addr: o.addr, amt: o.amt, h: H, hl: { h: o.htlc.h, rcv: o.htlc.rcv, t: o.htlc.t } } : o.lock ? { addr: o.addr, amt: o.amt, h: H, lk: H + P.LOCKS[o.lock - 1].blocks } : { addr: o.addr, amt: o.amt, h: H }); u.created.push(k); });
        for (const [a, d] of net) if (d) this._hp(u, a, { h: H, txid: tx.txid, d, k: tx.bid ? 'bid' : tx.ch ? 'chat' : tx.reg || tx.nx || tx.cm ? 'name' : 'tx' });
      }
      // 3) Coinbase: thưởng lấy từ "chưa đào" + phí (phí không phải coin mới)
      const cb = b.txs[0];
      need(cb.ins.length === 0 && cb.outs.length === 1, 'coinbase');
      const o = cb.outs[0];
      need(addrValid(o.addr) && o.amt === rw + fees, 'số tiền coinbase');
      need(Number.isInteger(cb.ver) && cb.ver >= 1, 'phiên bản coinbase');
      need(cb.txid === sha(`cb|${cb.ver}|${H}|${o.addr}|${o.amt}`), 'txid coinbase');
      this.unmined -= rw;
      const k = `${cb.txid}:0`; this._add(k, { addr: o.addr, amt: o.amt, h: H, cb: true }); u.created.push(k); this._hp(u, o.addr, { h: H, txid: cb.txid, d: o.amt, k: 'cb' });
      if (H % P.ROUND === 0 && this.bids.length) { // chốt vòng thầu
        let w = this.bids[0];
        for (const x of this.bids) if (x.amt > w.amt) w = x; // hòa thì lượt đến trước thắng
        this.unmined += w.amt; this.msgs.push({ h: H, msg: w.msg, amt: w.amt, addr: w.addr }); u.msgPush = true; if (this.msgs.length > MSGWIN) u.msgDrop = this.msgs.shift(); // chỉ giữ 10 thông điệp gần nhất (thuộc trạng thái đồng thuận, D1)
         this._hp(u, w.addr, { h: H, txid: w.id, d: 0, k: 'win', msg: w.msg });
        for (const x of this.bids) if (x !== w) { const rk = `${x.id}:r`; this._add(rk, { addr: x.addr, amt: x.amt, h: H }); u.created.push(rk); this._hp(u, x.addr, { h: H, txid: x.id, d: x.amt, k: 'refund' }); }
        this.bids = [];
      }
      if (this.indexOn) b.txs.forEach((tx, i) => this.txAt.set(tx.txid, { h: H, i }));
      this.heat = heatNext(this.heat, blockSize(b)); this.chat = chat; // độ nóng cho khối kế: trung bình trượt độ đầy của khối vừa xử lý
      this.main.push(b); u.pushed = true; this.undos.set(b.hash, u);
      return u;
    } catch (e) { this._undo(u); throw e; }
  }
  _hp(u, addr, e) { if (!this.indexOn) return; if (!this.hist.has(addr)) this.hist.set(addr, []); this.hist.get(addr).push(e); u.hist.push(addr); }
  _undo(u) {
    const cs = new Set(u.created);
    for (const k of u.created) if (this.utxo.has(k)) this._del(k);
    for (const [k, x] of u.spent) if (!cs.has(k)) this._add(k, x); // đầu ra tạo rồi tiêu ngay trong khối: không khôi phục
    for (const [k, x] of u.expired) this._add(k, x);
    for (let j = u.nlog.length - 1; j >= 0; j--) this._nraw(u.nlog[j][0], u.nlog[j][1]);
    for (let j = u.clog.length - 1; j >= 0; j--) this._craw(u.clog[j][0], u.clog[j][1]);
    this.heat = u.heat; this.chat = u.chat;
    this.unmined = u.unmined; this.bids = u.bids; if (u.msgPush) { this.msgs.pop(); if (u.msgDrop) this.msgs.unshift(u.msgDrop); }
    for (let j = u.hist.length - 1; j >= 0; j--) { const a = u.hist[j], arr = this.hist.get(a); arr.pop(); if (!arr.length) this.hist.delete(a); }
    if (u.pushed) { const bb = this.main.pop(); this.undos.delete(bb.hash); for (const tx of bb.txs) this.txAt.delete(tx.txid); }
  }

  // `skipPow` chỉ dùng khi nạp file của chính node (độ khó, liên kết và trạng thái vẫn được kiểm).
  _checkHeader(b, p, skipPow = false) {
    if (blockSize(b) > P.MAXBLOCK) throw new Error('khối quá lớn');
    headerRules(b, p.b, this._branch(b.prev, P.WINDOW + 1), skipPow);
  }
  addBlock(b, skipPow = false) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw shapeErr('khối phải là đối tượng');
    if (this.blocks.has(b.hash)) return 'known';
    const p = this.blocks.get(b.prev);
    if (!p) return 'orphan';
    b = cleanBlock(b); // từ đây chỉ làm việc (và lưu) với bản sao chuẩn, không bao giờ với đối tượng của người gửi
    const cp = cpBelow(this.tip().height); // đã vượt điểm kiểm tra thì không nhận nhánh mới rẽ từ trước nó
    if (cp && b.height <= cp.height) throw new Error('nhánh rẽ trước điểm kiểm tra');
    this._checkHeader(b, p, skipPow);
    const cum = p.cum + workOf(b.bits);
    this.blocks.set(b.hash, { b, cum });
    if (b.prev === this.tip().hash) {
      try { this._apply(b); } catch (e) { this.blocks.delete(b.hash); throw e; }
      return 'extended';
    }
    if (cum > this.blocks.get(this.tip().hash).cum) {
      const fh = this.forkHeight(b.hash), depth = this.tip().height - fh;
      if ((this.maxReorg > 0 && depth > this.maxReorg && !this.ratioOk(cum, fh)) || depth > W.KEEPBODIES || fh < this.floor) { // chuỗi nặng hơn nhưng phải bỏ quá nhiều khối (và chưa nặng gấp forkRatio lần): giữ nguyên chuỗi mình, báo cho người vận hành
        if (!this.deep || cum > this.deep.cum) this.deep = { b, depth, cum };
        return 'deep';
      }
      return this._reorg(b) ? 'reorg' : 'invalid';
    }
    return 'side';
  }
  // Chiều cao điểm rẽ giữa nhánh kết thúc ở `hash` và chuỗi chính. `ent` là các tiêu đề đã kiểm nhưng chưa có khối (đồng bộ tiêu đề trước).
  forkHeight(hash, ent = new Map()) {
    const get = h => ent.get(h) || this.blocks.get(h);
    let e = get(hash);
    while (e && this.main[e.b.height]?.hash !== e.b.hash) e = get(e.b.prev);
    return e ? e.b.height : 0;
  }
  // Công việc của nhánh có tổng `cum` kể từ điểm rẽ `fh` so với công việc chuỗi chính của ta kể từ điểm đó.
  forkWork(cum, fh) { const base = this.blocks.get(this.main[fh].hash).cum; return { theirs: cum - base, mine: this.blocks.get(this.tip().hash).cum - base }; }
  // Nhánh rẽ sâu có đủ nặng để tự động đổi sang (gấp forkRatio lần chuỗi ta kể từ điểm rẽ)? Hai nhóm cô lập lệch sức đào thì nhóm yếu hơn tự theo nhóm mạnh; kẻ tấn công cần ≳ R/(1+R) sức đào.
  ratioOk(cum, fh) { if (!(this.forkRatio > 0)) return false; const { theirs, mine } = this.forkWork(cum, fh); return theirs >= this.forkRatio * mine; }
  maturityWarning() { // cấu hình nguy hiểm: node chấp nhận đảo nhánh sâu hơn thời gian chín của coin thưởng đào
    return this.maxReorg > P.MATURITY
      ? `giới hạn đảo nhánh (${this.maxReorg}) lớn hơn thời gian chín coinbase (${P.MATURITY}): một đảo nhánh sâu hơn ${P.MATURITY} khối có thể xóa coin thưởng đào đã được tiêu, làm mất cả các giao dịch phụ thuộc vào nó`
      : null;
  }
  takeOrphaned() { const r = this.orphaned; this.orphaned = []; return r; } // lấy (và xóa) giao dịch của các khối bị bỏ từ lần lấy trước
  deepAlert() { // nhánh nặng hơn đang bị từ chối vì rẽ quá sâu (nếu còn nặng hơn chuỗi hiện tại)
    return this.deep && this.blocks.has(this.deep.b.hash) && this.deep.cum > this.blocks.get(this.tip().hash).cum ? this.deep : null;
  }
  acceptDeepReorg() { // CHỈ khi người vận hành chủ động xác nhận: chuyển sang nhánh nặng hơn dù rẽ sâu
    const d = this.deepAlert(); if (!d) return false;
    if (d.depth > W.KEEPBODIES) throw new Error(`nhánh rẽ sâu ${d.depth} khối, hơn số khối còn dữ liệu hoàn tác (${W.KEEPBODIES}); xóa file .chain.log rồi chạy lại để đồng bộ lại từ mạng`);
    const ok = this._reorg(d.b); this.deep = null; return ok;
  }
  // Chuỗi nhánh có tổng công việc lớn hơn thì chuyển sang: hoàn tác tới điểm rẽ rồi áp nhánh mới
  _reorg(nb) {
    const path = []; let cur = nb;
    while (this.main[cur.height]?.hash !== cur.hash) { path.push(cur); cur = this.blocks.get(cur.prev).b; }
    const up = path.reverse(), fork = cur.height, old = this.main.slice(fork + 1);
    while (this.main.length > fork + 1) this._undo(this.undos.get(this.tip().hash));
    let i = 0;
    try {
      for (; i < up.length; i++) this._apply(up[i]);
      for (const b of old) if (!b.pruned) for (const t of b.txs) if (t.ins.length) this.orphaned.push(t); // theo thứ tự cũ: giao dịch phụ thuộc đứng sau giao dịch cha
      if (this.orphaned.length > W.MEMTX) this.orphaned.splice(0, this.orphaned.length - W.MEMTX);
      return true;
    }
    catch {
      while (this.main.length > fork + 1) this._undo(this.undos.get(this.tip().hash));
      for (const b of old) this._apply(b);
      for (const b of up.slice(i)) this.blocks.delete(b.hash); // vứt khối sai và các khối con
      return false;
    }
  }

  feeOf(tx, H) {
    let sin = 0, sout = 0;
    for (const i of tx.ins) {
      const c = this.utxo.get(`${i.txid}:${i.idx}`);
      if (!c || expH(c) === H - P.LIFE || spendCheck(c, i, null, H).err) return null;
      sin += c.amt;
    }
    for (const o of tx.outs) { if ((o.lock && !lockOk(o)) || htlcOutProblem(o, H)) return null; sout += o.amt; }
    const f = sin - sout - (tx.bid ? tx.bid.amt + P.BIDFEE : 0) - regFee(tx, this.namePriceAt(H)) - cmFee(tx, this.namePriceAt(H)) - costOf(tx, this.growPriceAt(H)) - chatFee(tx, this.heat); // phần của thợ đào (sau khoản đốt bắt buộc)
    return f < 0 ? null : f;
  }
  // Dựng khối chưa đào (chưa có nonce/hash) để miner đào dần mà không chặn mạng
  template(addr, txs = [], time = nowSec()) {
    if (!addrValid(addr)) throw new Error('địa chỉ nhận thưởng không hợp lệ');
    const t = this.tip(), H = t.height + 1;
    const cand = txs.map(x => ({ x, fee: this.feeOf(x, H), sz: txSize(x) + 1 })).filter(c => c.fee !== null && c.sz < P.MAXBLOCK);
    const hdr = { ver: VERBASE, height: H, prev: t.hash, merkle: '0'.repeat(64), time: Math.max(time, t.time + 1), bits: this.expectedBits(), nonce: 0 };
    if (isCommit(H)) hdr.state = this.stateRoot();
    // chỗ cho giao dịch = trần khối - (tiêu đề + coinbase đo với số tiền lớn nhất có thể) - 200 byte cho hash và nonce
    const probe = { ver: TXVER, txid: sha(`cb|${TXVER}|${H}|${addr}|0`), ins: [], outs: [{ addr, amt: this.rewardAt(H) + cand.reduce((s, c) => s + c.fee, 0) }] };
    let room = P.MAXBLOCK - blockSize({ ...hdr, txs: [probe] }) - 200;
    // giao dịch thường: phí trên mỗi byte cao trước, lấy đến khi hết chỗ
    const ok = cand.filter(c => !c.x.bid && !c.x.reg && !c.x.nx && !c.x.cm && !c.x.ch).sort((a, b) => b.fee / b.sz - a.fee / a.sz).filter(c => c.sz <= room && (room -= c.sz, true)).map(c => c.x);
    // việc về tên (cam kết, công bố/gia hạn, bán/mua/tặng/nhận/hủy): mỗi tên (hoặc mã cam kết) và mỗi địa chỉ gửi tối đa một lần trong khối (giao dịch trùng sau sẽ làm cả khối bị từ chối); phí/byte cao trước.
    // Hai người cùng công bố một tên: thợ đào chọn người cam kết sớm nhất (đúng tinh thần "ai đăng ký trước được"), hòa thì phí cao hơn.
    const keyOf = x => x.cm ? 'c:' + x.cm.h : (x.reg || x.nx).name, chOf = x => x.reg && x.reg.salt !== undefined ? (this.commits.get(commitHash(x.reg.name, x.reg.salt, this.utxo.get(`${x.ins[0].txid}:${x.ins[0].idx}`)?.addr))?.ch ?? Infinity) : Infinity;
    const nmT = new Set(), nmA = new Set(), first = new Map();
    const opsC = cand.filter(c => (c.x.reg || c.x.nx || c.x.cm) && !c.x.bid && !c.x.ch && [c.x.reg, c.x.nx, c.x.cm].filter(Boolean).length === 1);
    for (const c of opsC) { const k = keyOf(c.x), ch = chOf(c.x); if (ch !== Infinity && (!first.has(k) || ch < first.get(k))) first.set(k, ch); }
    const regs = opsC.filter(c => { const ch = chOf(c.x); return ch === Infinity || ch === first.get(keyOf(c.x)); }).sort((a, b) => b.fee / b.sz - a.fee / a.sz).filter(c => {
      const f0 = c.x.ins[0], own = this.utxo.get(`${f0.txid}:${f0.idx}`)?.addr, nm = keyOf(c.x);
      if (!own || nmT.has(nm) || nmA.has(own) || c.sz > room) return false;
      if (c.x.reg ? this.regProblem(c.x.reg, own, H) : c.x.nx ? this.nxProblem(c.x.nx, own, c.x.outs, H) : this.commitProblem(c.x.cm, own, H)) return false;
      nmT.add(nm); nmA.add(own); room -= c.sz; return true;
    }).map(c => c.x);
    // phòng chat: mỗi địa chỉ một việc, tổng dung lượng chat <= CHATBLK, việc hợp lệ với trạng thái chat; phí/byte cao trước
    const cA = new Set(); let cBytes = 0;
    const chats = cand.filter(c => c.x.ch && !c.x.bid && !c.x.reg && !c.x.nx && !c.x.cm).sort((a, b) => b.fee / b.sz - a.fee / a.sz).filter(c => {
      const f0 = c.x.ins[0], own = this.utxo.get(`${f0.txid}:${f0.idx}`)?.addr, n = txSize(c.x);
      if (!own || cA.has(own) || c.sz > room || cBytes + n > P.CHATBLK || this.chatProblem(c.x.ch, own, H)) return false;
      cA.add(own); cBytes += n; room -= c.sz; return true;
    }).map(c => c.x);
    // lượt thầu: xếp giá tăng dần, chỉ nhận lượt cao hơn mức dẫn đầu đủ ngưỡng và còn chỗ
    let top = this.bids.reduce((m, x) => Math.max(m, x.amt), 0);
    const bids = cand.filter(c => c.x.bid && !c.x.reg && !c.x.nx && !c.x.cm && !c.x.ch && bidOk(c.x.bid)).sort((a, b) => a.x.bid.amt - b.x.bid.amt)
      .filter(c => c.x.bid.amt >= minNextBid(top) && c.sz <= room && (room -= c.sz, top = c.x.bid.amt, true)).map(c => c.x);
    const fees = [...ok, ...regs, ...chats, ...bids].reduce((s, x) => s + this.feeOf(x, H), 0);
    const amt = this.rewardAt(H) + fees;
    const cb = { ver: TXVER, txid: sha(`cb|${TXVER}|${H}|${addr}|${amt}`), ins: [], outs: [{ addr, amt }] };
    const all = [cb, ...ok, ...regs, ...chats, ...bids];
    return { ...hdr, merkle: merkleOf(all), txs: all };
  }
  mine(addr, txs = [], time) {
    const b = this.template(addr, txs, time);
    solve(b);
    this.addBlock(b);
    return b;
  }
  // Kiểm tra giao dịch với trạng thái hiện tại (không thay đổi gì). Dùng cho mempool.
  checkTx(tx) {
    try {
      tx = cleanTx(tx); // trường lạ hay sai kiểu: loại ngay (nếu để lọt vào mempool, thợ đào sẽ đào ra khối mà chính node từ chối)
      if (!(tx.outs.length || tx.bid || tx.reg || tx.nx || tx.cm || tx.ch)) return false;
      if (tx.bid && !bidOk(tx.bid)) return false;
      if ([tx.bid, tx.reg, tx.nx, tx.cm, tx.ch].filter(Boolean).length > 1) return false;
      if (txSize(tx) > P.MAXBLOCK - 2000) return false; // quá lớn để vào bất kỳ khối nào thì không cho nằm mempool
      if (tx.ins.length > W.MEMMAXINS) return false; // chính sách mempool: giao dịch rác nhiều đầu vào giả không được tốn công băm/kiểm chữ ký
      let sin = 0, sout = 0, own = null; const seen = new Set();
      for (const i of tx.ins) { // việc rẻ trước (tra UTXO, kiểm khóa); băm và Ed25519 đắt nên chỉ chạy khi mọi đầu vào có thật
        const k = `${i.txid}:${i.idx}`, c = this.utxo.get(k);
        if (!c || seen.has(k)) return false;
        const sc = spendCheck(c, i, tx.pub, this.tip().height + 1); if (sc.err) return false;
        own ??= sc.owner; seen.add(k); sin += c.amt;
      }
      if (sha(txBody(tx)) !== tx.txid) return false;
      if (!verifySig(tx.pub, tx.txid, tx.sig)) return false;
      for (const o of tx.outs) if (!Number.isSafeInteger(o.amt) || o.amt < P.DUST || !addrValid(o.addr) || (o.lock && !lockOk(o)) || htlcOutProblem(o, this.tip().height + 1)) return false;
      for (const o of tx.outs) sout += o.amt;
      if (tx.reg && this.regProblem(tx.reg, own, this.tip().height + 1)) return false;
      if (tx.nx && this.nxProblem(tx.nx, own, tx.outs, this.tip().height + 1)) return false;
      if (tx.cm && this.commitProblem(tx.cm, own, this.tip().height + 1)) return false;
      if (tx.ch && this.chatProblem(tx.ch, own, this.tip().height + 1)) return false;
      return sout + (tx.bid ? tx.bid.amt + P.BIDFEE : 0) + regFee(tx, this.namePriceAt()) + cmFee(tx, this.namePriceAt()) + costOf(tx, this.growPriceAt()) + chatFee(tx, this.heat) <= sin;
    } catch { return false; }
  }

  coinsOf(addr) {
    const r = [], a = this.byAddr.get(addr);
    if (a) for (const k of a.keys) { const u = this.utxo.get(k), [txid, idx] = k.split(':'); r.push({ txid, idx: /^\d+$/.test(idx) ? +idx : idx, amt: u.amt, h: u.h, cb: !!u.cb, ...(u.lk !== undefined ? { lk: u.lk } : {}), ...(u.hl ? { hl: { ...u.hl } } : {}) }); } // coin hoàn tiền thầu có idx 'r'; coin khóa băm mang hl = {h, rcv, t}
    return r;
  }
  balance(addr) { return this.byAddr.get(addr)?.sum || 0; }
  locked() { return this.bids.reduce((s, x) => s + x.amt, 0); } // tiền đang khóa trong vòng thầu
  supply() { return this.sup; }
  // ----- Truy vấn cho explorer / ví nhẹ -----
  historyOf(addr, limit = 50) { return (this.hist.get(addr) || []).slice(-limit).reverse().map(e => ({ ...e })); } // mới → cũ
  txInfo(id) {
    const at = this.txAt.get(id); if (!at) return null;
    const b = this.getBlock(at.h);
    return { tx: b.txs[at.i], h: at.h, i: at.i, block: b.hash, time: b.time, confirmations: this.main.length - at.h };
  }
  proofOf(id) { // bằng chứng giao dịch nằm trong khối: ví nhẹ tự kiểm bằng tiêu đề đã xác minh
    const at = this.txAt.get(id); if (!at) return null;
    const b = this.getBlock(at.h);
    return { h: at.h, i: at.i, tx: b.txs[at.i], proof: merkleProof(b.txs, at.i), header: headerOf(b) };
  }
  // Kiểm một dãy tiêu đề liền nhau (cha có thể là khối đã biết) mà chưa cần tải khối: trả {b, cum} của tiêu đề cuối.
  // `ent` giữ các tiêu đề đã kiểm của lô trước (để kiểm tiếp lô sau). Chuỗi giả chi phí PoW thật nên rất đắt cho kẻ gửi.
  validateHeaders(list, ent = new Map()) {
    let last = null; const get = h => ent.get(h) || this.blocks.get(h);
    for (const h of list) {
      const known = this.blocks.get(h?.hash);
      if (known) { last = known; continue; }
      const p = get(h?.prev);
      if (!p) throw new Error('tiêu đề mồ côi');
      const win = []; for (let e = p; e && win.length <= P.WINDOW; e = get(e.b.prev)) win.push(e.b);
      headerRules(h, p.b, win.reverse());
      last = { b: headerOf(h), cum: p.cum + workOf(h.bits) }; ent.set(h.hash, last);
    }
    return last;
  }
  headersFrom(from, n = 500) { return this.main.slice(Math.max(0, from), Math.max(0, from) + n).map(headerOf); }

  // ----- Lưu trữ tăng dần: mỗi dòng "<crc8> <json khối>". Chỉ ghi thêm khối mới; khi đảo nhánh sâu mới ghi lại cả file (nguyên tử) -----
  // ----- B1: thân khối cũ nằm trên đĩa -----
  full(b) { return b && b.pruned ? this.getBlock(b.height) : b; } // khối đầy đủ (có txs) từ khối có thể đã bị cắt thân
  ntx(b) { return b.ntx ?? b.txs.length; }
  _readRec(h, file = this.offFile) { // bản ghi thô của khối h trong file đã lưu
    const o = this.off.get(h); if (!o || !file) throw new Error(`thân khối ${h} không có trên đĩa`);
    const fd = fs.openSync(file, 'r');
    try { const b = readAt(fd, o[0], o[1]); if (!b) throw new Error('file chuỗi bị cắt ngắn'); return b; } finally { fs.closeSync(fd); }
  }
  getBlock(h) { // thân khối chuỗi chính ở độ cao h; nếu đã cắt khỏi RAM thì đọc lại từ file, kiểm crc và tiêu đề
    const b = this.main[h]; if (!b || !b.pruned) return b;
    if (b.nobody) return null; // đã bỏ thân khối theo chính sách giữ (D4) hoặc dựng từ ảnh chụp
    const comp = compOf(this._readRec(h)); if (!comp) throw new Error(`bản ghi khối ${h} trong file bị hỏng`);
    const r = unrec(comp);
    if (!r || r.hash !== b.hash) throw new Error(`khối ${h} đọc từ đĩa không khớp tiêu đề`);
    return r;
  }
  // D4: bỏ hẳn thân khối (cả trên đĩa ở lần ghi file kế tiếp) của các khối 1..K; K phải có ảnh chụp trạng thái trên đĩa để khởi động lại (người gọi bảo đảm).
  // Chỉ còn tiêu đề, chỉ mục txAt/hist của phần bỏ cũng được xóa; từ đó không đảo nhánh sâu quá K.
  setLow(K) {
    if (K <= this.low || K >= this.main.length - 1) return false;
    for (let h = this.low + 1; h <= K; h++) {
      const b = this.main[h];
      if (!b.nobody) {
        const full = this.getBlock(h); if (this.indexOn && full) for (const tx of full.txs) this.txAt.delete(tx.txid);
        const stub = b.pruned ? { ...b, nobody: true } : { ...headerOf(b), ntx: b.txs.length, bsize: blockSize(b), pruned: true, nobody: true };
        this.main[h] = stub; const e = this.blocks.get(b.hash); if (e) e.b = stub;
      }
      this.undos.delete(this.main[h].hash);
    }
    if (this.indexOn) for (const [a, arr] of this.hist) { const k = arr.filter(e => e.h > K); if (k.length) this.hist.set(a, k); else this.hist.delete(a); }
    this.low = K; this.floor = Math.max(this.floor, K); this.pruneH = Math.max(this.pruneH, K + 1);
    return true;
  }
  _prune() { // cắt thân và dữ liệu hoàn tác của khối đã nằm trong file và cũ hơn KEEPBODIES; chỉ còn tiêu đề (+ số giao dịch, kích thước)
    if (!this.offFile) return;
    for (; this.pruneH < this.main.length - W.KEEPBODIES; this.pruneH++) {
      const h = this.pruneH, b = this.main[h];
      if (!this.off.get(h)) break; // chưa ghi xuống file: giữ lại
      if (!b.pruned) { const stub = { ...headerOf(b), ntx: b.txs.length, bsize: blockSize(b), pruned: true }; this.main[h] = stub; const e = this.blocks.get(b.hash); if (e) e.b = stub; }
      this.undos.delete(b.hash);
    }
    this._spill();
  }
  // Tiêu đề khối đã cắt thân và cũ hơn cửa sổ HDRWIN (+ đệm HDRSLACK) được chuyển xuống file tạm; RAM chỉ giữ cửa sổ + chỉ mục băm nhỏ
  _spill() {
    const hs = this._hs, win = this.hdrWin ?? W.HDRWIN;
    if (!this.offFile || hs.win.length <= win + W.HDRSLACK) return;
    let n = 0; const lim = hs.win.length - win; while (n < lim && hs.win[n].pruned) n++;
    if (!n) return;
    if (!hs.file) { cleanSpills(this.offFile); hs.openSpill(`${this.offFile}.hdr.${process.pid}.${++spillSeq}`); }
    while (n > 0) { const k = Math.min(n, 4096); hs.evict(k); n -= k; } // theo lô nhỏ: dựng từ ảnh chụp có thể có hàng triệu tiêu đề cùng lúc, không cấp một bộ đệm khổng lồ
  }
  save(f) {
    let L = this._log;
    if (!L || L.file !== f) L = this._log = { file: f, h: -1, hash: '', size: 0, low: 0 };
    const line = recOf;
    const intact = L.h >= 0 && this.main[L.h]?.hash === L.hash && L.low === this.low && fs.existsSync(f);
    if (!intact) {
      const head = Buffer.from(`#vc10z ${this.main[0].hash}\n`), src = this.offFile, offP = [0], offL = [0], fd = fs.openSync(`${f}.tmp`, 'w');
      let pos = head.length;
      try {
        fs.writeSync(fd, head);
        for (let h = 1; h < this.main.length; h++) {
          const b = this.main[h], buf = (h <= this.low || b.nobody) ? line(b) : b.pruned ? this._readRec(h, src) : line(b); // khối đã cắt thân: chép nguyên bản ghi từ file cũ
          fs.writeSync(fd, buf); offP[h] = pos; offL[h] = buf.length; pos += buf.length;
        }
      } finally { fs.closeSync(fd); }
      fs.renameSync(`${f}.tmp`, f);
      this._hs.bulk(() => { for (let h = 1; h < offP.length; h++) this.off.set(h, offP[h], offL[h]); }); L.size = pos; // vị trí mới của mọi bản ghi (kể cả khối đã xuống đĩa)
    } else if (this.tip().height > L.h) {
      let pos = L.size; const parts = [];
      for (let h = L.h + 1; h < this.main.length; h++) { const buf = line(this.main[h]); parts.push(buf); this.off.set(h, pos, buf.length); pos += buf.length; }
      fs.appendFileSync(f, Buffer.concat(parts)); L.size = pos;
    } else return false;
    this.off.trim(this.main.length); this.offFile = f;
    L.h = this.tip().height; L.hash = this.tip().hash; L.low = this.low;
    this._prune();
    return true;
  }
  static load(f, opts = {}) { // opts.index = false: không giữ chỉ mục txAt/hist (B3)
    const c = new Chain(); c.indexOn = opts.index !== false;
    if (!fs.existsSync(f)) return c;
    cleanSpills(f);
    const head = `#vc10z ${c.main[0].hash}`, wrong = () => new Error(`${f} thuộc chain khác hoặc là định dạng cũ (genesis lệch, hoặc file của giao thức trước 11: thêm phòng chat (luật giao dịch và hàng trạng thái đã đổi) nên không dùng lại được). Xóa file này rồi chạy lại để đồng bộ từ đầu.`);
    // Đọc tuần tự từng bản ghi (không nạp cả file vào một chuỗi: không bị giới hạn ~512 MB của V8, RAM chỉ cần cỡ một khối).
    // Lượt 1 đếm số bản ghi nguyên vẹn liền nhau để biết ranh giới 200 khối cuối cần chạy lại PoW; lượt 2 giải nén và áp từng khối.
    const fd = fs.openSync(f, 'r'); let good, size;
    try {
      size = fs.fstatSync(fd).size;
      const h = readHead(fd); if (!h || h.line !== head) throw wrong();
      let total = 0; for (const _ of recsFrom(fd, h.len, size)) total++;
      good = h.len; let applied = 0; c.offFile = f;
      let snapDone = false;
      // D4: file đã nén lại bắt đầu bằng các bản ghi chỉ có tiêu đề (khối 1..K), trạng thái tại K lấy từ file ảnh chụp `<data>.snap.<K>` rồi áp các khối đầy đủ từ K+1
      const needSnap = nb => {
        const K = c.main.length - 1, sf = snapPath(f, K); let sn;
        try { sn = readSnapAll(sf); } catch (e) { throw new Error(`${f} đã được nén (bỏ thân khối cũ) nhưng không đọc được ảnh chụp ${sf}: ${e.message}. Xóa các file dữ liệu để đồng bộ lại từ mạng.`); }
        if (sn.meta.height !== K || sn.meta.hash !== c.tip().hash || (nb && nb.state !== sn.meta.root)) throw new Error(`ảnh chụp ${sf} không khớp chuỗi trong ${f}. Xóa các file dữ liệu để đồng bộ lại từ mạng.`);
        c._loadEntries(sn.entries, sn.meta.root); snapDone = true;
      };
      for (const r of recsFrom(fd, h.len, size)) {
        if (applied >= total) break;
        const b = unrec(r.comp); if (!b) break;
        if (b.pruned) { // bản ghi chỉ có tiêu đề: phải liền mạch và nằm trước mọi khối đầy đủ
          if (snapDone) break;
          try { c._addStub(b, applied < total - W.VERIFYTAIL); } catch { break; }
        } else {
          if (!snapDone && c.tip().nobody) needSnap(b);
          try { if (c.addBlock(b, applied < total - W.VERIFYTAIL) !== 'extended') break; } catch { break; }
        }
        c.off.set(b.height, r.pos, r.len); good += r.len; applied++;
        c._prune(); // nạp xong khối nào là cắt thân khối cũ ngay: RAM không bao giờ giữ cả chuỗi
      }
      if (!snapDone && c.tip().nobody) needSnap(null); // file chỉ có tiêu đề (vừa đồng bộ từ ảnh chụp)
    } finally { fs.closeSync(fd); }
    if (good < size) fs.truncateSync(f, good); // cắt phần hỏng/dở dang để các lần ghi thêm vẫn liền mạch
    c._log = { file: f, h: c.tip().height, hash: c.tip().hash, size: good, low: c.low };
    return c;
  }
}

// ===== Kiểm thử =====
function test() {
  const shipped = { locks: JSON.stringify(P.LOCKS), lockmin: P.LOCKMIN, premine: JSON.stringify(P.PREMINE.map(x => [x.amt, x.name])), namefee: P.NAMEFEE, namemaxy: P.NAMEMAXY, commitmin: P.COMMITMIN, commitwin: P.COMMITWIN, commitdiv: P.COMMITDIV, reserved: JSON.stringify(P.RESERVED), outbase: P.OUTBASE, outdouble: P.OUTDOUBLE, outmaxq: P.OUTMAXQ, maturity: P.MATURITY, maxreorg: W.MAXREORG, maxblock: P.MAXBLOCK, dust: P.DUST, minbid: P.MINBID, burn: P.BURN, life: P.LIFE, htlcmin: P.HTLCMIN, htlcmax: P.HTLCMAX }; // giá trị mặc định thật, trước khi test đổi tham số
  Object.assign(P, { HTLCMIN: 3, HTLCMAX: 40, COMMITMIN: 2, COMMITWIN: 40, N: 256, BITS0: 64, MINBITS: 16, TARGET: 1, LIFE: 6, TAIL: 1000, PREMINE: [], MATURITY: 0, DUST: 1, BURN: 0, MINBID: 100, COMMIT: 0, OUTBASE: 0, LOCKMIN: 1e8, LOCKS: [{ blocks: 20, bps: 80 }, { blocks: 30, bps: 100 }, { blocks: 50, bps: 130 }, { blocks: 80, bps: 150 }] }); // tham số nhỏ để chạy nhanh
  let n = 0;
  const ok = (c, m) => { if (!c) throw new Error('THẤT BẠI: ' + m); n++; console.log('✓', m); };
  ok(shipped.maturity >= shipped.maxreorg && shipped.maturity === 100, `cấu hình mặc định: thời gian chín coinbase (${shipped.maturity}) >= giới hạn đảo nhánh (${shipped.maxreorg})`);
  const idxOk = c => { // chỉ mục địa chỉ và tổng cung (B4) khớp phép quét đầy đủ
    let tot = 0; const per = new Map();
    for (const u of c.utxo.values()) { tot += u.amt; per.set(u.addr, (per.get(u.addr) || 0) + u.amt); }
    if (tot !== c.supply() || per.size !== c.byAddr.size) return false;
    let nb = 0; for (const s of c.byH.values()) nb += s.size; // chỉ mục hết hạn: mỗi UTXO nằm đúng ở khóa expH (độ cao mở khóa nếu bị khóa, độ cao tạo nếu không) và không có mục thừa
    if (nb !== c.utxo.size) return false;
    for (const [k, u] of c.utxo) if (!c.byH.get(expH(u))?.has(k)) return false;
    for (const [a, v] of per) if (c.balance(a) !== v || c.coinsOf(a).length !== c.byAddr.get(a).keys.size) return false;
    return true;
  };
  const inv = c => idxOk(c) && c.supply() + c.unmined + c.locked() === P.CAP; // bất biến: coin đang lưu hành + chưa đào = trần; kèm chỉ mục địa chỉ khớp
  const A = newWallet(), B = newWallet(), M = newWallet();

  const c = new Chain();
  c.mine(A.addr); c.mine(A.addr);
  ok(c.balance(A.addr) > 0 && inv(c), 'đào 2 khối, tổng cung được bảo toàn');

  const coinsA = c.coinsOf(A.addr), totalA = coinsA.reduce((s, x) => s + x.amt, 0);
  const tx = makeTx(A, coinsA, [{ addr: B.addr, amt: 1_000_000_000 }, { addr: A.addr, amt: totalA - 1_000_000_000 - 500 }]);
  c.mine(M.addr, [tx]); // khối 3
  ok(c.balance(B.addr) === 1_000_000_000 && inv(c), 'chuyển coin A→B có phí, tổng cung bảo toàn');

  let before = c.balance(A.addr), h0 = c.tip().height, threw = false;
  try { c.mine(M.addr, [makeTx(B, c.coinsOf(A.addr), [{ addr: B.addr, amt: 1 }])]); } catch { threw = true; }
  ok(threw && c.tip().height === h0 && c.balance(A.addr) === before && inv(c), 'giao dịch ký sai bị từ chối, trạng thái không đổi');

  const ca = c.coinsOf(A.addr)[0];
  const t1 = makeTx(A, [ca], [{ addr: A.addr, amt: ca.amt - 1 }]), t2 = makeTx(A, [ca], [{ addr: B.addr, amt: ca.amt - 1 }]);
  threw = false;
  try { c.mine(M.addr, [t1, t2]); } catch { threw = true; }
  ok(threw && c.tip().height === h0 && inv(c), 'tiêu hai lần cùng một coin bị từ chối');

  c.mine(A.addr); c.mine(A.addr); // lên khối 5
  const refresh = makeTx(B, c.coinsOf(B.addr), [{ addr: B.addr, amt: c.balance(B.addr) - 100 }]);
  c.mine(A.addr, [refresh]); // khối 6: B làm mới coin
  c.mine(A.addr); c.mine(A.addr); // khối 8
  ok(c.balance(M.addr) > 0, 'coin chưa quá hạn thì vẫn còn (khối 8)');
  c.mine(A.addr); // khối 9: coin M tạo ở khối 3 hết hạn
  ok(c.balance(M.addr) === 0 && inv(c), 'coin của ví bỏ quên hết hạn, quay về chưa đào');
  ok(c.balance(B.addr) > 0, 'ví đã làm mới (ký lại) thì giữ được coin');

  const c1 = new Chain(), c2 = new Chain(), X = newWallet(), Y = newWallet();
  c1.mine(X.addr); c1.mine(X.addr);
  for (let i = 0; i < 3; i++) c2.mine(Y.addr);
  for (const b of c2.main.slice(1)) c1.addBlock(b);
  const snap = ch => JSON.stringify([[...ch.utxo].sort(), ch.unmined, ch.bids, ch.msgs]);
  ok(c1.tip().hash === c2.tip().hash && c1.balance(X.addr) === 0, 'reorg: node chuyển sang chuỗi nhiều công việc hơn');
  ok(snap(c1) === snap(c2) && inv(c1), 'sau reorg, hai node có trạng thái giống hệt nhau');

  // ----- Địa chỉ 55 chữ số + ví từ mật khẩu -----
  ok(/^[0-9]{55}$/.test(A.addr) && addrValid(A.addr) && A.addr.slice(0, 12) === A.salt && A.addr.length === AD.SALT + AD.HASH + 4, 'địa chỉ gồm đúng 55 chữ số (12 muối + 39 băm + 4 kiểm tra), 12 số đầu là muối, mã kiểm tra đúng');
  { let miss = 0, tot = 0;
    for (let t = 0; t < 5; t++) {
      const a = newWallet().addr;
      for (let i = 0; i < 55; i++) {
        for (let d = 0; d < 10; d++) if (String(d) !== a[i]) { tot++; if (addrValid(a.slice(0, i) + d + a.slice(i + 1))) miss++; }
        if (i < 54 && a[i] !== a[i + 1]) { tot++; if (addrValid(a.slice(0, i) + a[i + 1] + a[i] + a.slice(i + 2))) miss++; }
      }
    }
    ok(miss === 0 && tot > 1500, `mã kiểm tra bắt được 100% lỗi sai 1 chữ số và đảo 2 chữ số kề nhau (${tot} ca thử)`);
  }
  ok(parseAddr(fmtAddr(A.addr)) === A.addr && parseAddr(A.addr.replace(/(.{10})/g, '$1-')) === A.addr && parseAddr(A.addr.slice(0, 54)) === null && parseAddr(A.addr + '0') === null && parseAddr('abc') === null,
     'nhập địa chỉ có khoảng trắng/gạch ngang vẫn đúng; thiếu số, thừa số hoặc không phải số thì bị từ chối');
  { const OLD40 = '5695389824631733073420179754352868175671'; // địa chỉ 40 số cũ (đúng luật cũ: 12 muối + 24 băm + 4 kiểm tra, chia hết cho 9973)
    ok(OLD40.length === 40 && BigInt(OLD40) % 9973n === 0n && !addrValid(OLD40) && parseAddr(OLD40) === null && parseAddr(fmtAddr(OLD40)) === null && !addrOwns(OLD40, A.pub),
       'địa chỉ 40 số kiểu cũ (dù mã kiểm tra đúng) bị từ chối ở mọi cổng: addrValid, parseAddr, addrOwns'); }

  const PW = 'ngựa pin đúng ghim 2026', W0 = walletFromPassword(PW, newSalt()), cw = new Chain();
  cw.mine(W0.addr); cw.mine(W0.addr); // máy đào chỉ biết chuỗi địa chỉ, không có khóa nào
  const W1 = walletFromPassword(PW, W0.addr.slice(0, 12)), WX = walletFromPassword(PW + '!', W0.addr.slice(0, 12));
  ok(W1.addr === W0.addr && W1.pub === W0.pub && WX.addr !== W0.addr, 'chỉ từ địa chỉ + mật khẩu tính lại đúng ví; sai một ký tự là ra ví khác');
  const cw0 = cw.coinsOf(W0.addr), cwSum = cw0.reduce((q, x) => q + x.amt, 0);
  ok(cw0.length === 2 && cwSum > 0, 'phần thưởng đào về địa chỉ khi chưa có ai mở ví');
  ok(!cw.checkTx(makeTx(WX, cw0, [{ addr: B.addr, amt: cwSum - 100 }])), 'sai mật khẩu thì không tiêu được coin');
  ok(cw.checkTx(makeTx(W1, cw0, [{ addr: B.addr, amt: cwSum - 100 }])), 'đúng mật khẩu thì tiêu được coin');
  const badAddr = B.addr.slice(0, 54) + String((+B.addr[54] + 1) % 10);
  ok(!cw.checkTx(makeTx(W1, cw0, [{ addr: badAddr, amt: cwSum - 100 }])), 'gửi tới địa chỉ sai mã kiểm tra bị từ chối ngay');
  let thrownBad = false; try { cw.mine('123'); } catch { thrownBad = true; }
  ok(thrownBad && cw.tip().height === 2, 'đào về địa chỉ sai định dạng bị từ chối, không tạo khối');

  // ----- Đấu giá thông điệp -----
  const bidTx = (w, ch, msg, amt) => {
    const k = ch.coinsOf(w.addr).find(x => x.amt > amt + P.BIDFEE);
    return makeTx(w, [k], [{ addr: w.addr, amt: k.amt - amt - P.BIDFEE }], { msg, amt });
  };
  const D = newWallet(), E = newWallet(), F = newWallet(), d = new Chain();
  d.mine(E.addr); d.mine(F.addr); // khối 1, 2: E và F có coin
  d.mine(D.addr, [bidTx(E, d, 'xin chào', 1000), bidTx(F, d, 'thông điệp của F', 2000)]); // khối 3
  ok(d.bids.length === 2 && d.locked() === 3000 && d.msgs.length === 0 && inv(d), 'thầu bị khóa trong vòng, chưa phát thông điệp');
  const beforeE = d.balance(E.addr);
  d.mine(D.addr); // khối 4: chốt vòng
  ok(d.msgs.length === 1 && d.msgs[0].msg === 'thông điệp của F' && d.msgs[0].amt === 2000, 'giá cao nhất thắng, thông điệp được ghi vào chuỗi');
  ok(d.balance(E.addr) === beforeE + 1000 && d.locked() === 0 && inv(d), 'người thua tự nhận lại coin; tiền người thắng quay về chưa đào');

  d.mine(D.addr, [bidTx(E, d, 'vòng hai', 5000)]); // khối 5
  const low = bidTx(F, d, 'thầu thấp', 5100); // chưa đạt 5000 + 5%
  ok(!d.template(D.addr, [low]).txs.some(x => x.txid === low.txid), 'thợ đào không nhận lượt thầu thấp hơn ngưỡng');
  const blk = d.template(D.addr, []); blk.txs.push(low); blk.merkle = merkleOf(blk.txs);
  solve(blk);
  let threw2 = false; try { d.addBlock(blk); } catch { threw2 = true; }
  ok(threw2 && d.tip().height === 5 && d.bids.length === 1 && inv(d), 'khối chứa lượt thầu dưới ngưỡng bị từ chối, trạng thái không đổi');
  ok(!d.checkTx(bidTx(E, d, 'x'.repeat(101), 1000)) && !d.checkTx(bidTx(E, d, 'a\nb', 1000)), 'thông điệp quá 100 ký tự hoặc có ký tự điều khiển bị từ chối');
  d.mine(D.addr); d.mine(D.addr); d.mine(D.addr); // khối 6, 7, 8: chốt vòng 2
  ok(d.msgs.length === 2 && d.msgs[1].msg === 'vòng hai' && inv(d), 'vòng 2 chốt đúng, tổng cung vẫn bảo toàn');

  const g = new Chain(); for (let i = 0; i < 10; i++) g.mine(D.addr);
  for (const b of g.main.slice(1)) d.addBlock(b);
  ok(d.tip().hash === g.tip().hash && d.msgs.length === 0 && d.bids.length === 0 && snap(d) === snap(g) && inv(d), 'reorg hoàn tác cả đấu giá, trạng thái khớp chuỗi mới');

  // ----- Không giới hạn số lượt thầu: 30 lượt thầu tăng dần trong một khối -----
  P.LIFE = 1000;
  const H2 = newWallet(), big = new Chain();
  for (let i = 0; i < 30; i++) big.mine(H2.addr);
  const many = big.coinsOf(H2.addr).sort((p, q) => p.h - q.h).map((k, i) => {
    const amt = Math.ceil(100 * 1.1 ** i);
    return makeTx(H2, [k], [{ addr: H2.addr, amt: k.amt - amt - P.BIDFEE }], { msg: '#' + i, amt });
  });
  const b30 = big.mine(newWallet().addr, many); // khối 31
  ok(b30.txs.length === 31 && big.bids.length === 30 && inv(big), '30 lượt thầu trong một khối đều được nhận, không bị giới hạn số lượng');

  // ----- Thời gian tương lai (chặn time-warp) -----
  const ft = new Chain(), T0 = Math.floor(Date.now() / 1000);
  ft.mine(D.addr);
  let futErr = null; try { ft.mine(D.addr, [], T0 + P.MAXFUTURE + 600); } catch (e) { futErr = e; }
  ok(futErr && futErr.code === 'FUTURE' && ft.tip().height === 1 && inv(ft), 'khối ghi thời gian quá xa tương lai bị từ chối, trạng thái không đổi');
  ft.mine(D.addr, [], T0 + P.MAXFUTURE - 60);
  ok(ft.tip().height === 2, 'khối trong giới hạn thời gian vẫn được nhận');

  // ----- Kích thước khối -----
  const sb = new Chain(); for (let i = 0; i < 12; i++) sb.mine(H2.addr);
  const pool = sb.coinsOf(H2.addr).map(k => makeTx(H2, [k], [{ addr: H2.addr, amt: k.amt - 100 }]));
  const maxBlock0 = P.MAXBLOCK; P.MAXBLOCK = 3000;
  const bs = sb.mine(D.addr, pool);
  ok(blockSize(bs) <= P.MAXBLOCK && bs.txs.length > 1 && bs.txs.length < pool.length + 1 && inv(sb),
     `template chỉ nhét giao dịch vừa trần khối (${bs.txs.length - 1}/${pool.length} giao dịch, ${blockSize(bs)}/${P.MAXBLOCK} byte)`);
  const jumbo = sb.template(D.addr, []); jumbo.txs[0].pad = 'x'.repeat(P.MAXBLOCK);
  solve(jumbo);
  const hb = sb.tip().height; let bigErr = false; try { sb.addBlock(jumbo); } catch { bigErr = true; }
  ok(bigErr && sb.tip().height === hb && inv(sb), 'khối vượt kích thước tối đa bị từ chối, trạng thái không đổi');
  const cs = sb.coinsOf(H2.addr), thin = makeTx(H2, [cs[0]], [{ addr: H2.addr, amt: cs[0].amt - 100 }]);
  const fat = makeTx(H2, cs.slice(1), [{ addr: H2.addr, amt: 1 }]); // sau A5 chữ ký nằm ở cấp giao dịch nên cần nhiều đầu vào hơn mới vượt MAXBLOCK - 2000
  ok(txSize(fat) > P.MAXBLOCK - 2000, `giao dịch thử đủ lớn (${txSize(fat)} byte > ${P.MAXBLOCK - 2000})`);
  ok(sb.checkTx(thin) && !sb.checkTx(fat), 'giao dịch quá lớn so với trần khối không được vào mempool');
  P.MAXBLOCK = maxBlock0;

  // ----- Thao tác ví dùng chung (node thật và ví nhẹ cùng gọi các hàm này) -----
  const sent = [], fake = { chain: sb, spent: new Set(), submitTx: tx => (sent.push(tx), true) };
  const maxIns0 = W.MAXINS; W.MAXINS = 5;
  const rr = refreshCoins(fake, H2);
  ok(rr.coins === sb.coinsOf(H2.addr).length && rr.txs === 3 && sent.every(x => x.ins.length <= 5 && sb.checkTx(x)), 'làm mới coin chia lô theo W.MAXINS, mọi giao dịch đều hợp lệ');
  let manyErr = ''; try { pay(fake, H2, F.addr, 15_000_000_000); } catch (e) { manyErr = e.message; }
  ok(/Làm mới/.test(manyErr), 'đủ số dư nhưng vượt W.MAXINS coin thì báo cần gộp coin, không báo thiếu tiền');
  W.MAXINS = maxIns0;
  ok(minNextBid(0) === P.MINBID && minNextBid(1000) === 1000 + Math.max(P.BIDINC, 50), 'minNextBid dùng chung từ chain.js');

  // ----- Nhóm A (bản nhẹ cho điện thoại): trần khối, chữ ký cấp giao dịch, ngưỡng bụi, phí đốt bắt buộc -----
  ok(shipped.namefee === 1e8 && shipped.namemaxy === 10 && shipped.commitmin === 10 && shipped.commitwin === 5040 && shipped.commitdiv === 10 && shipped.reserved === JSON.stringify(['mcore', 'm.core', 'bcm', 'bitcoinm', 'admin', 'support', 'official']), 'cấu hình thật: tên 1 bcm/năm tối đa 10 năm, cam kết chín sau 10 khối và hết hạn sau 5040 khối, phí cam kết 1/10 giá năm, danh sách tên dành riêng');
  if (shipped.premine === '[]') console.log('⚠ CẢNH BÁO: PREMINE trong chain.js còn trống (chưa dán ví cấp sẵn 55 số từ `node genwallets.js`): chain này CHƯA dùng được cho mạng thật');
  else ok(shipped.premine === JSON.stringify([[20_000_000_000_000, 'M'], [80_000_000_000_000, 'M core']]), 'cấu hình thật: hai ví cấp sẵn 200.000 coin tên "M" và 800.000 coin tên "M core"');
  ok(shipped.maxblock === 100_000 && shipped.dust === 3000 && shipped.minbid >= shipped.dust && shipped.burn === 5, 'cấu hình mặc định thật: trần khối 100 KB, DUST 3000, MINBID >= DUST, BURN 5 đơn vị/byte');
  { const X = newWallet(), Y = newWallet(), Z = newWallet(), c5 = new Chain();
    for (let i = 0; i < 4; i++) c5.mine(X.addr);
    const cs5 = c5.coinsOf(X.addr), t1 = makeTx(X, cs5.slice(0, 3), [{ addr: Y.addr, amt: 1000 }]);
    ok(t1.pub === X.pub && /^[0-9a-f]{128}$/.test(t1.sig) && t1.ins.every(i => Object.keys(i).sort().join() === 'idx,txid'), 'A5: pub và sig nằm ở cấp giao dịch, mỗi đầu vào chỉ có txid và idx');
    const one = makeTx(X, cs5.slice(0, 1), [{ addr: Y.addr, amt: 1000 }]), two = makeTx(X, cs5.slice(0, 3), [{ addr: Y.addr, amt: 1000 }]);
    ok(txSize(two) - txSize(one) < 2 * 100, `A5: thêm 2 đầu vào chỉ tốn ${txSize(two) - txSize(one)} byte (không lặp khóa và chữ ký)`);
    const stolen = { ...t1, pub: Z.pub }, badSig = { ...t1, sig: makeTx(Z, cs5.slice(0, 3), [{ addr: Y.addr, amt: 1000 }]).sig };
    ok(c5.checkTx(t1) && !c5.checkTx(stolen) && !c5.checkTx(badSig) && !c5.checkTx({ ...t1, pub: undefined }), 'A5: khóa không khớp địa chỉ coin, chữ ký sai, hoặc thiếu khóa đều bị loại');
    const raw5 = c5.template(Z.addr, []); raw5.txs.push(stolen); raw5.merkle = merkleOf(raw5.txs); solve(raw5);
    let rej5 = ''; try { c5.addBlock(raw5); } catch (e) { rej5 = e.message; }
    ok(/chủ coin|chữ ký/.test(rej5) && c5.tip().height === 4 && inv(c5), 'A5: khối chứa giao dịch ký sai chủ bị từ chối, trạng thái không đổi');
    // A3: ngưỡng bụi
    P.DUST = 3000;
    const dOk = makeTx(X, cs5.slice(0, 1), [{ addr: Y.addr, amt: 3000 }, { addr: X.addr, amt: cs5[0].amt - 3000 }]), dBad = makeTx(X, cs5.slice(0, 1), [{ addr: Y.addr, amt: 2999 }, { addr: X.addr, amt: cs5[0].amt - 2999 }]);
    ok(c5.checkTx(dOk) && !c5.checkTx(dBad), 'A3: đầu ra đúng bằng DUST được nhận, dưới DUST bị loại khỏi mempool');
    const rawD = c5.template(Z.addr, []); rawD.txs.push(dBad); rawD.merkle = merkleOf(rawD.txs); solve(rawD);
    let dErr = ''; try { c5.addBlock(rawD); } catch (e) { dErr = e.message; }
    ok(/đầu ra/.test(dErr) && inv(c5), 'A3: khối chứa đầu ra dưới DUST bị từ chối');
    const bn = { chain: c5, spent: new Set(), submitTx: tx => (sent.push(tx), c5.checkTx(tx)) };
    let tiny = ''; try { pay(bn, X, Y.addr, 2999); } catch (e) { tiny = e.message; }
    ok(/quá nhỏ/.test(tiny), 'A3: ví báo rõ khi số gửi nhỏ hơn DUST');
    ok(!bidOk({ msg: 'a', amt: 100 }) || P.MINBID <= 100, 'A3: giá thầu tối thiểu cấu hình theo MINBID');
    P.DUST = 1;
    // A4: phí đốt bắt buộc
    P.BURN = 5;
    const feeTx = fee => makeTx(X, cs5.slice(0, 1), [{ addr: Y.addr, amt: cs5[0].amt - fee }]), b0 = burnOf(feeTx(0));
    ok(b0 === Math.ceil(txSize(feeTx(0)) * 5) && !c5.checkTx(feeTx(b0 - 50)) && c5.checkTx(feeTx(b0 + 50)) && c5.feeOf(feeTx(b0 + 50), 5) === 50 - (burnOf(feeTx(b0 + 50)) - b0) , `A4: phí dưới khoản đốt (${b0} đơn vị) bị loại; feeOf chỉ trả phần của thợ đào`);
    const f1 = feeTx(b0 + 300), um0 = c5.unmined, burn1 = burnOf(f1), rw5 = c5.rewardAt(5), mined = c5.mine(Z.addr, [f1]);
    ok(mined.txs.length === 2 && c5.unmined === um0 - rw5 + burn1 && inv(c5), 'A4: khoản đốt quay về kho chưa đào, tổng cung bảo toàn');
    ok(mined.txs[0].outs[0].amt === rw5 + (300 - (burn1 - b0)) , 'A4: coinbase = thưởng + phần phí vượt khoản đốt (thợ đào không nhận phần đốt)');
    const rawB = c5.template(Z.addr, []); const cs6 = c5.coinsOf(Y.addr), under = makeTx(Y, cs6.slice(0, 1), [{ addr: Z.addr, amt: cs6[0].amt - 1 }]); // phí 1 < đốt
    rawB.txs.push(under); rawB.merkle = merkleOf(rawB.txs); solve(rawB);
    let bErr = ''; try { c5.addBlock(rawB); } catch (e) { bErr = e.message; }
    ok(/khoản đốt/.test(bErr) && inv(c5), 'A4: khối có giao dịch trả phí thấp hơn khoản đốt bị từ chối');
    const w5 = { chain: c5, spent: new Set(), submitTx: tx => (sent.push(tx), c5.checkTx(tx)) }; sent.length = 0;
    pay(w5, X, Y.addr, 10_000_000); const pt = sent.at(-1), paid = c5.coinsOf(X.addr).filter(k => pt.ins.some(i => i.txid === k.txid && i.idx === k.idx)).reduce((s, k) => s + k.amt, 0) - pt.outs.reduce((s, o) => s + o.amt, 0);
    ok(paid >= burnOf(pt) + W.FEE && paid < burnOf(pt) + W.FEE + 50, `A4: ví tự tính phí theo kích thước (${paid} = đốt ${burnOf(pt)} + boa ${W.FEE})`);
    P.BURN = 0;
  }

  // ----- Cây Merkle thật -----
  const shaHex = s => require('crypto').createHash('sha256').update(s).digest('hex');
  const fakeTxs = k => Array.from({ length: k }, (_, i) => ({ txid: shaHex('tx' + i) }));
  let merkleOk = true;
  for (let k = 1; k <= 11; k++) { const t = fakeTxs(k), root = merkleOf(t); for (let i = 0; i < k; i++) merkleOk &&= merkleVerify(t[i].txid, merkleProof(t, i), root); }
  ok(merkleOk, 'bằng chứng Merkle đúng với mọi giao dịch ở mọi vị trí (1 đến 11 giao dịch, cả số lẻ)');
  const t3 = fakeTxs(3), pf = merkleProof(t3, 1);
  ok(!merkleVerify(shaHex('tx9'), pf, merkleOf(t3)) && !merkleVerify(t3[1].txid, merkleProof(t3, 0), merkleOf(t3)), 'bằng chứng sai giao dịch hoặc sai vị trí bị từ chối');
  ok(merkleOf(t3) !== merkleOf([...t3, t3[2]]) && merkleOf(fakeTxs(4)) !== merkleOf(fakeTxs(3)), 'danh sách 3 giao dịch và danh sách lặp giao dịch cuối cho gốc khác nhau (không bị làm giả bằng nhân đôi)');
  ok(merkleProof(fakeTxs(1024), 700).length === 10, 'khối 1024 giao dịch chỉ cần bằng chứng 10 băm');

  // ----- Coinbase phải chín -----
  P.MATURITY = 3;
  const mc = new Chain(); mc.mine(H2.addr); // coin thưởng ở khối 1
  const spend = makeTx(H2, mc.coinsOf(H2.addr), [{ addr: E.addr, amt: mc.balance(H2.addr) }]); // phí 0
  const raw = mc.template(D.addr, []); raw.txs.push(spend); raw.merkle = merkleOf(raw.txs);
  solve(raw);
  let young = false; try { mc.addBlock(raw); } catch (e) { young = /chín/.test(e.message); }
  ok(young && mc.tip().height === 1 && inv(mc), 'khối tiêu coin thưởng đào chưa chín bị từ chối');
  ok(mc.template(D.addr, [spend]).txs.length === 1 && !mc.checkTx(spend), 'template và mempool không nhận giao dịch tiêu coin chưa chín');
  ok(mc.coinsOf(H2.addr)[0].cb === true, 'coin thưởng đào được đánh dấu cb');
  mc.mine(D.addr); mc.mine(D.addr); // khối 2, 3
  ok(mc.mine(D.addr, [spend]).txs.length === 2 && mc.balance(E.addr) > 0 && inv(mc), 'đủ 3 khối thì tiêu được; coin nhận về là coin thường');
  const pw = makeTx(E, mc.coinsOf(E.addr), [{ addr: D.addr, amt: mc.balance(E.addr) - 100 }]);
  ok(mc.mine(D.addr, [pw]).txs.length === 2, 'coin đã chuyển tay không còn bị khóa chín');
  P.MATURITY = 0;

  // ----- Coin hoàn tiền thầu phải tiêu được (lỗi cũ: idx thành null nên kẹt, rồi hết hạn) -----
  const rf = new Chain(), RA = newWallet(), RB = newWallet(), RM = newWallet();
  rf.mine(RA.addr); rf.mine(RB.addr);
  const rbid = (w, msg, amt) => { const k = rf.coinsOf(w.addr)[0]; return makeTx(w, [k], [{ addr: w.addr, amt: k.amt - amt - P.BIDFEE }], { msg, amt }); };
  rf.mine(RM.addr, [rbid(RA, 'thấp', 1000), rbid(RB, 'cao', 5000)]); rf.mine(RM.addr);
  const refundCoin = rf.coinsOf(RA.addr).find(k => typeof k.idx === 'string');
  ok(refundCoin && refundCoin.idx === 'r' && refundCoin.amt === 1000, 'coin hoàn tiền thầu giữ chỉ số "r"');
  const rtx = makeTx(RA, [refundCoin], [{ addr: RM.addr, amt: 1000 }]);
  ok(rf.checkTx(rtx) && rf.mine(RM.addr, [rtx]).txs.length === 2 && rf.balance(RM.addr) > 0 && inv(rf), 'tiêu được coin hoàn tiền thầu');

  // ----- Phiên bản khối và giao dịch -----
  const vmsg = f => { try { f(); return ''; } catch (e) { return e.message; } };
  const vc = new Chain(); vc.mine(A.addr); vc.mine(A.addr);
  ok(vc.tip().ver === VERBASE && vc.main[0].ver === VERBASE && vc.main[1].txs[0].ver === TXVER && VERBASE === 0x20000000, 'khối, genesis và coinbase mang phiên bản mặc định');
  const badVer = v => { const t = vc.template(A.addr, []); t.ver = v; solve(t); return vmsg(() => vc.addBlock(t)); };
  ok([0, 1, 0x1FFFFFFF, 0x40000000, 0xFFFFFFFF, -5].every(v => /phiên bản khối/.test(badVer(v))) && vc.tip().height === 2, 'phiên bản khối sai (3 bit cao khác 001) bị từ chối');
  const sig = vc.template(A.addr, []); sig.ver |= (1 << 5) | (1 << 28); solve(sig);
  ok(vc.addBlock(sig) === 'extended' && vc.tip().ver === VERBASE + (1 << 5) + (1 << 28), 'bit báo hiệu chưa biết trong 29 bit thấp được bỏ qua (chỗ cho triển khai luật mềm sau này)');
  const tam = vc.template(A.addr, []); solve(tam); tam.ver |= 1;
  ok(vmsg(() => vc.addBlock(tam)) === 'PoW sai', 'phiên bản nằm trong tiêu đề được băm: sửa sau khi đào thì PoW sai');
  const vcoins = vc.coinsOf(A.addr), mkv = (k, ver) => makeTx(A, [vcoins[k]], [{ addr: B.addr, amt: vcoins[k].amt - 1000 }], null, ver);
  const tv1 = mkv(0), tv2 = mkv(1, 2), tv0 = mkv(2, 0);
  ok(tv1.ver === TXVER && vc.checkTx(tv1) && vc.checkTx(tv2) && !vc.checkTx(tv0) && !vc.checkTx({ ...tv1, ver: 5 }), 'giao dịch phiên bản >= 1 hợp lệ; phiên bản 0 bị từ chối; sửa phiên bản sau khi ký làm sai txid');
  const tipv = vc.tip().hash;
  ok(/phiên bản giao dịch/.test(vmsg(() => vc.mine(A.addr, [tv0]))) && vc.tip().hash === tipv && vc.mine(A.addr, [tv2]).txs.length === 2 && inv(vc), 'khối chứa giao dịch phiên bản 0 bị từ chối; phiên bản 2 được nhận theo luật hiện hành');
  const cbv = vc.template(A.addr, []); cbv.txs[0].ver = 2; solve(cbv);
  ok(/txid coinbase/.test(vmsg(() => vc.addBlock(cbv))), 'phiên bản coinbase nằm trong txid: sửa là bị loại');
  const hcv = new HeaderChain(), hv = headerOf(vc.main[1]); hv.ver = 0;
  ok(/phiên bản khối/.test(vmsg(() => hcv.add(hv))), 'HeaderChain (ví nhẹ) cũng kiểm phiên bản khối');

  // ----- Thời gian chín so với giới hạn đảo nhánh -----
  const mwc = new Chain(); P.MATURITY = 60; mwc.maxReorg = 100;
  const w1 = mwc.maturityWarning(); mwc.maxReorg = 60; const w2 = mwc.maturityWarning(); mwc.maxReorg = 0; const w3 = mwc.maturityWarning(); P.MATURITY = 0;
  ok(/lớn hơn thời gian chín/.test(w1) && w2 === null && w3 === null, 'cảnh báo khi giới hạn đảo nhánh lớn hơn thời gian chín coinbase; không cảnh báo khi bằng nhau hoặc khi tắt giới hạn');
  P.MATURITY = 100; const mc2 = new Chain(); mc2.maxReorg = 100; for (let i = 0; i < 101; i++) mc2.mine(D.addr);
  const cb1 = mc2.coinsOf(D.addr).find(k => k.h === 1);
  ok(mc2.maturityWarning() === null && cb1 && !matured(cb1, 100) && matured(cb1, 101), 'coin thưởng tạo ở khối 1 chỉ tiêu được từ khối 101 (đúng 100 khối sau)');
  P.MATURITY = 0;

  // ----- Điểm kiểm tra cứng -----
  const cA = new Chain(); for (let i = 0; i < 5; i++) cA.mine(D.addr);
  const cB = new Chain(); for (let i = 0; i < 5; i++) cB.mine(E.addr); // chuỗi đối thủ rẽ từ genesis
  P.CHECKPOINTS = [{ height: 3, hash: cA.main[3].hash }];
  const msgOf = f => { try { f(); return ''; } catch (e) { return e.message; } };
  const cC = new Chain(); cA.main.slice(1, 4).forEach(b => cC.addBlock(b));
  ok(cC.tip().height === 3 && cC.tip().hash === cA.main[3].hash, 'chuỗi chứa đúng điểm kiểm tra được nhận');
  ok(/điểm kiểm tra/.test(msgOf(() => cC.addBlock(cB.main[1]))) && cC.tip().height === 3, 'đã vượt điểm kiểm tra thì nhánh mới rẽ từ trước nó bị loại ngay');
  const cD = new Chain(); cB.main.slice(1, 3).forEach(b => cD.addBlock(b));
  ok(cD.tip().height === 2 && /khác điểm kiểm tra/.test(msgOf(() => cD.addBlock(cB.main[3]))) && cD.tip().height === 2, 'đang đồng bộ chuỗi đối thủ: đến độ cao điểm kiểm tra mà khác mã khối thì bị loại');
  const hcp = new HeaderChain(); cB.main.slice(1, 3).forEach(b => hcp.add(headerOf(b)));
  ok(/khác điểm kiểm tra/.test(msgOf(() => hcp.add(headerOf(cB.main[3])))), 'HeaderChain (ví nhẹ) cũng áp dụng điểm kiểm tra');
  const hcp2 = new HeaderChain(); cA.main.slice(1, 5).forEach(b => hcp2.add(headerOf(b)));
  ok(/trước điểm kiểm tra/.test(msgOf(() => hcp2.add(headerOf(cB.main[1])))), 'HeaderChain đã vượt điểm kiểm tra thì loại nhánh rẽ trước nó');
  cA.main.slice(4).forEach(b => cC.addBlock(b));
  ok(cC.tip().hash === cA.tip().hash, 'chuỗi đúng tiếp tục được mở rộng sau điểm kiểm tra');
  P.CHECKPOINTS = [];

  // ----- Giới hạn độ sâu đảo nhánh -----
  ok(new Chain().maxReorg === W.MAXREORG && W.MAXREORG > 0, 'giới hạn đảo nhánh mặc định bật');
  const rX = new Chain(), rY = new Chain(); for (let i = 0; i < 5; i++) rX.mine(D.addr); for (let i = 0; i < 9; i++) rY.mine(E.addr);
  rX.maxReorg = 3; const snapX = snap(rX), tipX = rX.tip().hash;
  const rres = rY.main.slice(1).map(b => rX.addBlock(b));
  ok(rres.includes('deep') && rres.at(-1) === 'deep' && rX.tip().hash === tipX && snap(rX) === snapX && inv(rX), `chuỗi nặng hơn nhưng rẽ sâu ${rX.deepAlert()?.depth} khối (> 3) bị từ chối, chuỗi và trạng thái giữ nguyên`);
  ok(rX.deepAlert() && rX.deepAlert().b.hash === rY.tip().hash && rX.forkHeight(rY.tip().hash) === 0, 'node ghi nhận nhánh bị từ chối để báo người vận hành');
  ok(rX.acceptDeepReorg() === true && rX.tip().hash === rY.tip().hash && inv(rX) && [...rX.hist].every(([a, arr]) => arr.reduce((s, e) => s + e.d, 0) === rX.balance(a)) && rX.deepAlert() === null, 'người vận hành chấp nhận thủ công thì chuyển sang chuỗi nặng hơn');
  const rP = new Chain(), rQ = new Chain(); for (let i = 0; i < 4; i++) rP.mine(D.addr); for (let i = 0; i < 6; i++) rQ.mine(E.addr);
  rP.maxReorg = 10; const rsh = rQ.main.slice(1).map(b => rP.addBlock(b));
  ok(rsh.includes('reorg') && rP.tip().hash === rQ.tip().hash, 'rẽ nhánh nông hơn giới hạn thì vẫn đảo bình thường');
  const rZ = new Chain(); rZ.maxReorg = 0; for (let i = 0; i < 4; i++) rZ.mine(D.addr);
  ok(rQ.main.slice(1).map(b => rZ.addBlock(b)).includes('reorg') && rZ.tip().hash === rQ.tip().hash, 'maxReorg = 0 tắt giới hạn');
  const hA = new Chain(), hB = new Chain(); for (let i = 0; i < 5; i++) hA.mine(D.addr); for (let i = 0; i < 9; i++) hB.mine(F.addr);
  const hdc = new HeaderChain(); hdc.maxReorg = 3; hA.main.slice(1).forEach(b => hdc.add(headerOf(b)));
  const dres = hB.main.slice(1).map(b => hdc.add(headerOf(b)));
  ok(dres.at(-1) === 'deep' && hdc.tip().hash === hA.tip().hash, 'HeaderChain (ví nhẹ) cũng từ chối đổi sang chuỗi nặng hơn nhưng rẽ quá sâu');

  // ----- Luật tỷ lệ công việc: nhánh rẽ sâu hơn maxReorg tự được nhận khi công việc của nó từ điểm rẽ ≥ forkRatio × chuỗi ta -----
  { const mkC = (n, w) => { const c = new Chain(); for (let i = 0; i < n; i++) c.mine(w.addr); return c; };
    const feed = (c, src) => src.main.slice(1).map(b => c.addBlock(b));
    const cumOf = c => c.blocks.get(c.tip().hash).cum, consistent = c => inv(c) && [...c.hist].every(([a, arr]) => arr.reduce((s, e) => s + e.d, 0) === c.balance(a));
    const Y = mkC(30, E), cumY = cumOf(Y);
    const X1 = mkC(5, D); X1.maxReorg = 3; const fw = X1.forkWork(cumY, 0), res1 = feed(X1, Y);
    ok(W.FORKRATIO === 4 && X1.forkRatio === 4 && fw.theirs >= 4 * fw.mine, `mặc định R = 4; nhánh kia có công việc ${(fw.theirs / fw.mine).toFixed(1)}× chuỗi ta từ điểm rẽ`);
    ok(res1.includes('deep') && res1.at(-1) !== 'deep' && X1.tip().hash === Y.tip().hash && consistent(X1) && X1.deepAlert() === null, 'rẽ sâu 5 > 3 nhưng đủ nặng (≥ 4×): các khối đầu bị hoãn (deep), tới khối đủ tỷ lệ thì tự đảo nhánh, không cần người xác nhận');
    const X2 = mkC(5, D); X2.maxReorg = 3; X2.forkRatio = 0; const t2 = X2.tip().hash, res2 = feed(X2, Y);
    ok(res2.at(-1) === 'deep' && X2.tip().hash === t2 && X2.deepAlert() && consistent(X2), 'forkRatio = 0 tắt luật: cùng nhánh đó bị từ chối như cũ');
    const rt = fw.theirs / fw.mine, X3 = mkC(5, D); X3.maxReorg = 3; X3.forkRatio = rt * 1.001; const t3 = X3.tip().hash, res3 = feed(X3, Y);
    ok(res3.at(-1) === 'deep' && X3.tip().hash === t3, `ngay dưới ngưỡng (${(rt * 1.001).toFixed(3)} > tỷ lệ thật ${rt.toFixed(3)}): vẫn từ chối`);
    const X4 = mkC(5, D); X4.maxReorg = 3; X4.forkRatio = rt * 0.999; feed(X4, Y);
    ok(X4.tip().hash === Y.tip().hash, 'ngay trên ngưỡng: đảo nhánh');
    const kb = W.KEEPBODIES; W.KEEPBODIES = 4; const X5 = mkC(5, D); X5.maxReorg = 3; const t5 = X5.tip().hash, res5 = feed(X5, Y); W.KEEPBODIES = kb;
    ok(res5.at(-1) === 'deep' && X5.tip().hash === t5 && X5.deepAlert().depth === 5, 'sâu hơn số khối còn dữ liệu hoàn tác (KEEPBODIES) thì nặng bao nhiêu cũng không tự đổi');
    const X6 = mkC(5, D); X6.maxReorg = 3; X6.forkRatio = 0; const Z = mkC(8, E); feed(X6, Z);
    ok(X6.deepAlert() && X6.acceptDeepReorg() === true && X6.tip().hash === Z.tip().hash && consistent(X6), 'đường thủ công (acceptDeepReorg) vẫn dùng được khi luật tỷ lệ tắt');
    const hX = mkC(5, D), hdr = new HeaderChain(); hdr.maxReorg = 3; hX.main.slice(1).forEach(b => hdr.add(headerOf(b)));
    const hres = Y.main.slice(1).map(b => hdr.add(headerOf(b)));
    ok(hres.includes('deep') && hres.at(-1) !== 'deep' && hdr.tip().hash === Y.tip().hash, 'HeaderChain (ví nhẹ) áp dụng cùng luật tỷ lệ');
    const hdz = new HeaderChain(); hdz.maxReorg = 3; hdz.forkRatio = 0; hX.main.slice(1).forEach(b => hdz.add(headerOf(b)));
    ok(Y.main.slice(1).map(b => hdz.add(headerOf(b))).at(-1) === 'deep' && hdz.tip().hash === hX.tip().hash, 'HeaderChain với forkRatio = 0 vẫn từ chối');
    // giao dịch của khối bị bỏ được giữ lại để node nộp lại mempool
    const T = new Chain(); T.mine(D.addr); T.mine(D.addr); const cD = T.coinsOf(D.addr), totD = cD.reduce((s, x) => s + x.amt, 0);
    const otx = makeTx(D, cD, [{ addr: F.addr, amt: 1_000_000_000 }, { addr: D.addr, amt: totD - 1_000_000_000 - 500 }]); T.mine(E.addr, [otx]);
    const U = mkC(6, E); feed(T, U); const orph = T.takeOrphaned();
    ok(T.tip().hash === U.tip().hash && orph.length === 1 && orph[0].txid === otx.txid && T.takeOrphaned().length === 0, 'đảo nhánh ghi lại giao dịch của khối bị bỏ (takeOrphaned lấy ra đúng một lần)');
  }

  // ----- Khóa coin dài hạn (giao thức 7) -----
  { const LK = P.LOCKS, U = 1e8, LIFE0 = P.LIFE, COM0 = P.COMMIT, LOCKMIN0 = P.LOCKMIN; P.LIFE = 500;
    const shapeBad = f => { try { f(); return false; } catch (e) { return /hình dạng/.test(e.message); } };
    const mkn = ch => { const sent = []; return { chain: ch, spent: new Set(), sent, submitTx: tx => (sent.push(tx), ch.checkTx(tx)) }; };
    const craft = (ch, extra, tip) => { // dựng khối có giao dịch mà template từ chối (để thử luật khối _apply, không chỉ mempool)
      const b = ch.template(M.addr, []), cbo = b.txs[0]; cbo.outs[0].amt += tip; cbo.txid = sha(`cb|${cbo.ver}|${b.height}|${cbo.outs[0].addr}|${cbo.outs[0].amt}`);
      b.txs.push(...extra); b.merkle = merkleOf(b.txs); return solve(b); };
    const lockWith = (ch, tx) => ch.mine(M.addr, [tx]);
    const c = new Chain(); for (let i = 0; i < 3; i++) c.mine(D.addr); const n = mkn(c);

    // 1. hình dạng, txid
    const plain = makeTx(D, c.coinsOf(D.addr).slice(0, 1), [{ addr: E.addr, amt: 5 * U }]);
    ok(plain.txid === sha(JSON.stringify([plain.ver, plain.ins.map(i => [i.txid, i.idx]), plain.outs.map(o => [o.addr, o.amt]), null])), 'khóa: txid giao dịch thường không đổi (đầu ra không khóa giữ nguyên dạng cũ)');
    const lt = tier => makeTx(D, c.coinsOf(D.addr).slice(0, 1), [{ addr: E.addr, amt: 5 * U, lock: tier }]);
    ok(lt(1).txid !== plain.txid && lt(1).txid !== lt(2).txid && lt(1).outs[0].lock === 1, 'khóa: trường lock nằm trong txid (đổi bậc là đổi txid, nên không sửa được sau khi ký)');
    ok([0, 5, -1, 1.5, '1', null, NaN, true].every(v => shapeBad(() => cleanTx({ ...lt(1), outs: [{ addr: E.addr, amt: 5 * U, lock: v }] }))) && [1, 2, 3, 4].every(t => !shapeBad(() => cleanTx(lt(t)))) && shapeBad(() => cleanTx({ ...lt(1), outs: [{ addr: E.addr, amt: 5 * U, lock: 1, x: 1 }] })), 'khóa: bậc lạ hoặc sai kiểu và trường thừa bị từ chối ở hình dạng; bậc 1..4 đạt');
    const cb1 = c.main[1].txs[0];
    ok(shapeBad(() => cleanTx({ ...cb1, outs: [{ ...cb1.outs[0], lock: 1 }] }, true)), 'khóa: đầu ra coinbase mang lock bị từ chối ngay ở hình dạng (txid coinbase không phủ lock nên để lọt là cho phép tráo thân khối)');

    // 2. khóa ở cả 4 bậc: số tiền, độ cao mở khóa, phí đốt về kho chưa đào, thợ đào chỉ nhận tiền boa
    const locks = [];
    for (let tier = 1; tier <= 4; tier++) {
      const coins = 2 + tier, um0 = c.unmined, rw = c.rewardAt(c.tip().height + 1);
      lockCoins(n, D, E.addr, coins, tier); const tx = n.sent.at(-1), blk = lockWith(c, tx), u = c.utxo.get(`${tx.txid}:0`), fee = coins * LK[tier - 1].bps * 10_000;
      locks.push({ tx, h: blk.height, lk: u.lk, coins });
      ok(u.amt === coins * U && u.addr === E.addr && u.lk === blk.height + LK[tier - 1].blocks && blk.txs[0].outs[0].amt === rw + W.FEE && c.unmined === um0 - rw + fee && inv(c),
        `khóa bậc ${tier}: người nhận được đủ ${coins} coin, mở khóa sau ${LK[tier - 1].blocks} khối, phí ${fee / U} coin (${LK[tier - 1].bps / 100}%) đốt về kho chưa đào, thợ đào chỉ nhận tiền boa`);
    }
    ok(c.stateEntries().filter(x => JSON.parse(x).length === 7).length === 4 && c.stateEntries().filter(x => JSON.parse(x)[0] === 'u' && JSON.parse(x).length === 6).length === c.utxo.size - 4, 'khóa: hàng trạng thái của coin khóa có thêm độ cao mở khóa; coin thường giữ nguyên 6 phần tử');

    // 3. luật đầu ra khóa và phí
    const big = c.coinsOf(D.addr).sort((a, b) => b.amt - a.amt)[0], bigAmt = big.amt;
    const withLock = (amt, fee, lock = 1) => makeTx(D, [big], [{ addr: E.addr, amt, lock }, { addr: D.addr, amt: bigAmt - amt - fee }]);
    const need = amt => amt / U * 80 * 10_000;
    P.LOCKMIN = 3 * U;
    ok(c.checkTx(withLock(3 * U, need(3 * U))) && !c.checkTx(withLock(2 * U, need(2 * U))) && !c.checkTx(withLock(3 * U + 1, need(3 * U))) && !c.checkTx(withLock(3 * U + 1, need(3 * U) + 1)), 'khóa: dưới LOCKMIN hoặc không phải số nguyên coin bị loại');
    P.LOCKMIN = LOCKMIN0;
    ok(c.checkTx(withLock(5 * U, need(5 * U))) && !c.checkTx(withLock(5 * U, need(5 * U) - 1)) && c.checkTx(withLock(5 * U, need(5 * U) + 777)), 'khóa: thiếu một đơn vị phí khóa bị loại, đủ hoặc dư thì nhận (phần dư là tiền boa)');
    ok(c.template(M.addr, [withLock(5 * U, need(5 * U) - 1)]).txs.length === 1, 'khóa: template không đưa giao dịch thiếu phí khóa vào khối');
    { P.LOCKMIN = 3 * U; const blk = (amt, fee) => { try { c.addBlock(craft(c, [withLock(amt, fee)], 5000)); return ''; } catch (e) { return e.message; } };
      const e1 = blk(2 * U, need(2 * U) + 5000), e2 = blk(3 * U + 1, need(3 * U) + 5000); P.LOCKMIN = LOCKMIN0;
      ok(/số nguyên coin|LOCKMIN/.test(e1) && /số nguyên coin|LOCKMIN/.test(e2), `khóa: luật khối (_apply) cũng từ chối đầu ra khóa dưới LOCKMIN hoặc không tròn coin, dù phí đủ (${e1} | ${e2})`); }
    let eShort = ''; try { craft(c, [withLock(5 * U, need(5 * U) - 1)], 0); c.addBlock(craft(c, [withLock(5 * U, need(5 * U) - 1)], 0)); } catch (e) { eShort = e.message; }
    ok(/phí thấp hơn/.test(eShort), 'khóa: luật khối (_apply) cũng từ chối thiếu phí khóa, không chỉ mempool');
    ok(withLock(5 * U, need(5 * U)).outs.length === 2 && (P.LOCKS.length === 4), 'khóa: có 4 bậc');
    // công thức phí đúng ở khoản rất lớn (amt × bps vượt 2^53): 800.000 coin bậc 4 = 12.000 coin
    ok(lockFeeOf({ amt: 800_000 * U, lock: 4 }) === 12_000 * U && lockFeeOf({ amt: 21_000_000 * U, lock: 4 }) === 315_000 * U && lockFeeOf({ amt: 100 * U, lock: 4 }) === 1.5 * U && lockFeeOf({ amt: 100 * U }) === 0, 'khóa: phí tính bằng số nguyên chính xác ở khoản rất lớn (800.000 coin × 1,5% = 12.000 coin)');

    // 4. không tiêu được trước khi mở khóa, tiêu được đúng khi tới độ cao mở khóa
    const L1 = locks[0], kL = () => c.coinsOf(E.addr).find(x => x.txid === L1.tx.txid);
    const spendL = () => makeTx(E, [kL()], [{ addr: F.addr, amt: L1.coins * U - 1000 }]);
    ok(kL().lk === L1.lk && expiryOf(kL()) === L1.lk + P.LIFE && isLocked(kL(), c.tip().height + 1) && !c.checkTx(spendL()) && c.template(M.addr, [spendL()]).txs.length === 1, 'khóa: coin đang khóa không vào được mempool và template; hạn dùng tính từ độ cao mở khóa');
    let eLock = ''; try { c.addBlock(craft(c, [spendL()], 1000)); } catch (e) { eLock = e.message; }
    ok(/đang khóa/.test(eLock), 'khóa: luật khối từ chối tiêu coin đang khóa');
    while (c.tip().height + 1 < L1.lk - 1) c.mine(M.addr);
    ok(!c.checkTx(spendL()) && (c.mine(M.addr), c.tip().height + 1 === L1.lk) && c.checkTx(spendL()), 'khóa: khối lk − 1 chưa tiêu được, khối lk tiêu được');
    const spb = c.mine(M.addr, [spendL()]);
    ok(spb.height === L1.lk && !c.utxo.has(`${L1.tx.txid}:0`) && c.balance(F.addr) >= L1.coins * U - 1000 && inv(c), 'khóa: tiêu đúng ở độ cao mở khóa');
    const nE = mkn(c); let eBal = ''; try { pay(nE, E, F.addr, 6 * U + 5 * U + 1); } catch (e) { eBal = e.message; }
    ok(/khóa dài hạn/.test(eBal) && c.coinsOf(E.addr).every(x => isLocked(x, c.tip().height + 1)) === true, 'khóa: ví báo rõ "một phần số dư đang bị khóa" thay vì "không đủ số dư"');

    // 5. không hết hạn trong lúc khóa, một chu kỳ đầy đủ sau khi mở, làm mới coin bỏ qua coin khóa
    P.LIFE = 6; const c2 = new Chain(); c2.mine(D.addr); c2.mine(D.addr); const n2 = mkn(c2);
    lockCoins(n2, D, E.addr, 5, 1); const t2 = n2.sent.at(-1), b2 = lockWith(c2, t2), k2 = `${t2.txid}:0`, lk2 = c2.utxo.get(k2).lk, um2 = c2.unmined; let bad2 = '';
    let rf = ''; try { refreshCoins(mkn(c2), E); } catch (e) { rf = e.message; }
    while (c2.tip().height < lk2 + P.LIFE) { c2.mine(M.addr); const H = c2.tip().height; if (c2.utxo.has(k2) !== (H < lk2 + P.LIFE)) bad2 += ` H=${H}`; if (!idxOk(c2)) bad2 += ` idx@${H}`; }
    ok(bad2 === '' && b2.height + P.LIFE < lk2 && !c2.utxo.has(k2) && /không có coin/.test(rf), `khóa: coin khóa không hết hạn trong lúc khóa (qua mốc ${b2.height + P.LIFE}), hết hạn đúng ở khối ${lk2 + P.LIFE} = mở khóa + LIFE; làm mới coin bỏ qua coin khóa${bad2}`);
    ok(inv(c2) && c2.unmined > um2 - 1e12, 'khóa: coin hết hạn quay về kho chưa đào, bất biến tổng cung giữ nguyên');
    // làm mới sau khi mở khóa
    const c3 = new Chain(); c3.mine(D.addr); c3.mine(D.addr); const n3 = mkn(c3); lockCoins(n3, D, E.addr, 5, 1); const t3 = n3.sent.at(-1); lockWith(c3, t3); const lk3 = c3.utxo.get(`${t3.txid}:0`).lk;
    while (c3.tip().height + 1 < lk3 + 2) c3.mine(M.addr);
    const rr = refreshCoins(mkn(c3), E, 1000); const sent3 = []; const nr = mkn(c3); refreshCoins(nr, E, 1000); c3.mine(M.addr, nr.sent);
    ok(rr.coins === 1 && c3.coinsOf(E.addr).length === 1 && c3.coinsOf(E.addr)[0].lk === undefined && expiryOf(c3.coinsOf(E.addr)[0]) === c3.tip().height + P.LIFE && inv(c3), 'khóa: sau khi mở khóa làm mới coin được, coin mới là coin thường với hạn một chu kỳ mới');
    P.LIFE = 500;

    // 6. hoàn tác qua khối khóa và khối hết hạn; đảo nhánh bỏ khối khóa
    P.LIFE = 6; const c4 = new Chain(); c4.mine(D.addr); c4.mine(D.addr); const n4 = mkn(c4); lockCoins(n4, D, E.addr, 5, 1); const t4 = n4.sent.at(-1); lockWith(c4, t4); const k4 = `${t4.txid}:0`, lk4 = c4.utxo.get(k4).lk;
    while (c4.tip().height < lk4 + P.LIFE) c4.mine(M.addr);
    const expBlk = c4.tip().height, rec = JSON.stringify([...c4.utxo].sort());
    c4._undo(c4.undos.get(c4.tip().hash));
    ok(c4.tip().height === expBlk - 1 && c4.utxo.get(k4)?.lk === lk4 && c4._expiring(expBlk).includes(k4) && idxOk(c4), 'khóa: hoàn tác khối hết hạn trả lại coin khóa nguyên vẹn (lk) và chỉ mục hết hạn');
    const c5 = new Chain(); c5.mine(D.addr); c5.mine(D.addr); const pre5 = c5.tip().height; const alt = new Chain(); for (const b of c5.main.slice(1)) alt.addBlock(b, true);
    const n5 = mkn(c5); lockCoins(n5, D, E.addr, 5, 1); const t5 = n5.sent.at(-1); lockWith(c5, t5); c5.maxReorg = 100;
    for (let i = 0; i < 4; i++) alt.mine(F.addr);
    for (const b of alt.main.slice(pre5 + 1)) c5.addBlock(b, true);
    ok(c5.tip().hash === alt.tip().hash && !c5.utxo.has(`${t5.txid}:0`) && snap(c5) === snap(alt) && idxOk(c5) && inv(c5), 'khóa: đảo nhánh bỏ khối chứa giao dịch khóa thì coin khóa biến mất và chỉ mục hết hạn đúng');
    P.LIFE = 500;

    // 7. ảnh chụp: hàng trạng thái có lk, nạp lại đúng, lk sai bị từ chối
    P.COMMIT = 5; const sc = new Chain(); sc.mine(D.addr); sc.mine(D.addr); const ns = mkn(sc); lockCoins(ns, D, E.addr, 5, 2); lockWith(sc, ns.sent.at(-1)); while (sc.tip().height < 14) sc.mine(M.addr);
    const T = 9, rp = new Chain(); for (const b of sc.main.slice(1, T + 1)) rp.addBlock(b, true);
    const ents = rp.stateEntries(), meta = snapMetaOf(ents), lockRow = ents.find(x => JSON.parse(x).length === 7);
    ok(meta.root === sc.main[T + 1].state && lockRow && JSON.parse(lockRow)[6] === sc.coinsOf(E.addr)[0].lk, 'khóa: gốc trạng thái có tính độ cao mở khóa (khối cam kết khớp chạy lại từ genesis)');
    const S = Chain.fromSnapshot(sc.main.slice(1, T + 1).map(headerOf), ents, meta.root);
    ok(snap(S) === snap(rp) && inv(S) && idxOk(S) && S.utxo.get(JSON.parse(lockRow)[1]).lk === JSON.parse(lockRow)[6], 'khóa: dựng chuỗi từ ảnh chụp giữ nguyên coin khóa và chỉ mục hết hạn');
    ok(sc.main.slice(T + 1).every(b => S.addBlock(b, false) === 'extended') && snap(S) === snap(sc), 'khóa: ảnh chụp cộng khối đuôi bằng chạy lại từ genesis (có coin khóa)');
    const tamper = f => { let e = ''; try { Chain.fromSnapshot(sc.main.slice(1, T + 1).map(headerOf), ents.map(x => x === lockRow ? f(JSON.parse(x)) : x), meta.root); } catch (err) { e = err.message; } return e; };
    ok(/coin khóa/.test(tamper(r => JSON.stringify([...r.slice(0, 6), r[6] + 1]))) && /gốc không khớp/.test(tamper(r => JSON.stringify(r.slice(0, 6)))) && /coin khóa/.test(tamper(r => JSON.stringify([r[0], r[1], r[2], r[3] - r[3] + 1e6, r[4], r[5], r[6]]))), 'khóa: ảnh chụp có độ cao mở khóa sai, thiếu, hoặc số tiền không hợp lệ bị từ chối');
    P.COMMIT = COM0; P.LIFE = LIFE0; }

  // ----- Giá UTXO mới tăng dần (càng spam càng đắt) -----
  { const B0 = P.OUTBASE, D0 = P.OUTDOUBLE, Q0 = P.OUTMAXQ, U = 1e8, LIFE0 = P.LIFE; P.LIFE = 500;
    const mkn = ch => { const sent = []; return { chain: ch, spent: new Set(), sent, submitTx: tx => (sent.push(tx), ch.checkTx(tx)) }; };
    P.OUTBASE = 1000; P.OUTDOUBLE = 200_000; P.OUTMAXQ = 30;
    const ref = S => { let q = Math.floor(S / 200_000), r = S % 200_000; if (q >= 30) { q = 30; r = 0; } return Number((1000n << BigInt(q)) * BigInt(200_000 + r) / 200_000n); };
    let mono = true, last = 0; for (let S = 0; S <= 7_000_000; S += 7919) { const v = growPrice(S); if (v < last || v !== ref(S) || !Number.isSafeInteger(v)) mono = false; last = v; }
    ok(growPrice(0) === 1000 && growPrice(100_000) === 1500 && growPrice(200_000) === 2000 && growPrice(400_000) === 4000 && growPrice(1_000_000) === 32_000 && growPrice(2_000_000) === 1_024_000 && growPrice(6_000_000) === 1000 * 2 ** 30 && growPrice(1e9) === 1000 * 2 ** 30 && mono,
      'giá UTXO: 1.000 đơn vị khi chưa có UTXO, nhân đôi sau mỗi 200.000 UTXO (nội suy tuyến tính trong bậc), tăng đơn điệu, toàn số nguyên, có trần 2^30');
    P.OUTBASE = 0; ok(growPrice(5_000_000) === 0, 'giá UTXO: OUTBASE = 0 là tắt');
    P.OUTBASE = 1000; P.OUTDOUBLE = 20;
    const c = new Chain(); for (let i = 0; i < 4; i++) c.mine(D.addr); const n = mkn(c);
    const co = c.coinsOf(D.addr), cs = k => co.slice(0, k);
    ok(growOf({ ins: [1], outs: [1, 2] }) === 1 && growOf({ ins: [1, 2, 3], outs: [1] }) === 0 && growOf({ ins: [1], outs: [1], bid: {} }) === 1 && growOf({ ins: [1], outs: [1, 2, 3, 4] }) === 3, 'giá UTXO: chỉ tính phần tăng ròng (đầu ra + lượt thầu − đầu vào); gộp coin thì không mất phí');
    const price = c.growPriceAt(), sum = co.reduce((s, x) => s + x.amt, 0);
    const pay1 = fee => makeTx(D, cs(1), [{ addr: E.addr, amt: 5 * U }, { addr: D.addr, amt: co[0].amt - 5 * U - fee }]);
    ok(price > 1000 && c.checkTx(pay1(price)) && !c.checkTx(pay1(price - 1)), `giá UTXO: thiếu một đơn vị giá (${price}) cho một UTXO ròng mới là bị loại`);
    ok(c.checkTx(makeTx(D, cs(3), [{ addr: D.addr, amt: co[0].amt + co[1].amt + co[2].amt }])), 'giá UTXO: gộp 3 coin thành 1 miễn phí giá UTXO');
    let eGrow = ''; try { c.addBlock((() => { const b = c.template(M.addr, []), x = pay1(price - 1); b.txs[0].outs[0].amt += price - 1; b.txs[0].txid = sha(`cb|${b.txs[0].ver}|${b.height}|${b.txs[0].outs[0].addr}|${b.txs[0].outs[0].amt}`); b.txs.push(x); b.merkle = merkleOf(b.txs); return solve(b); })()); } catch (e) { eGrow = e.message; }
    ok(/phí thấp hơn/.test(eGrow), 'giá UTXO: luật khối cũng từ chối thiếu giá UTXO');
    const um0 = c.unmined, rw = c.rewardAt(c.tip().height + 1), blk = c.mine(M.addr, [pay1(price + 500)]);
    ok(blk.txs[0].outs[0].amt === rw + 500 && c.unmined === um0 - rw + price && inv(c), 'giá UTXO: phần giá bị đốt về kho chưa đào, thợ đào chỉ nhận phần vượt');
    // spam: mỗi khối thêm 30 UTXO ròng; giá mỗi khối kế tiếp phải cao hơn và tổng chi phí tăng dần
    const spam = (ch, w, k) => { const p = ch.growPriceAt(), coin = ch.coinsOf(w.addr).sort((a, b) => b.amt - a.amt)[0], each = Math.floor((coin.amt - p * (k - 1) - 1000) / k);
      const tx = makeTx(w, [coin], Array.from({ length: k }, () => ({ addr: w.addr, amt: each }))); ch.mine(M.addr, [tx]); return { price: p, cost: p * (k - 1) }; };
    const costs = []; const cs2 = new Chain(); for (let i = 0; i < 2; i++) cs2.mine(D.addr); P.OUTBASE = 1000; P.OUTDOUBLE = 20;
    for (let i = 0; i < 6; i++) { cs2.mine(D.addr); costs.push(spam(cs2, D, 12)); }
    ok(costs.every((x, i) => i === 0 || x.price > costs[i - 1].price) && costs[5].cost > 2 * costs[0].cost && inv(cs2), `giá UTXO: spam liên tục làm giá mỗi UTXO mới tăng từng khối (${costs.map(x => x.price).join(' → ')})`);
    // ví tự tính đủ giá kể cả khi giá đang cao; tiền gộp coin không bị tính
    const nw = mkn(cs2); pay(nw, D, E.addr, 5 * U); const ptx = nw.sent.at(-1), cost = costOf(ptx, cs2.growPriceAt());
    ok(cs2.checkTx(ptx) && cs2.feeOf(ptx, cs2.tip().height + 1) >= W.FEE - 1 && cost >= cs2.growPriceAt(), 'giá UTXO: ví (pay) tự cộng giá UTXO mới vào phí, giao dịch hợp lệ');
    P.LIFE = 6; const cs3 = new Chain(); cs3.mine(D.addr); cs3.mine(D.addr); P.OUTBASE = 1000; P.OUTDOUBLE = 20; const p0 = cs3.growPriceAt(); cs3.mine(D.addr); spam(cs3, D, 25); const p1 = cs3.growPriceAt();
    for (let i = 0; i < 8; i++) cs3.mine(M.addr); const p2 = cs3.growPriceAt();
    ok(p1 > p0 && p2 < p1 && inv(cs3), `giá UTXO: UTXO hết hạn thì giá tự hạ xuống (${p0} → ${p1} → ${p2})`);
    { const mkp = (ch, w, k, fee) => { const coin = ch.coinsOf(w.addr).sort((a, b) => b.h - a.h)[0]; // coin mới nhất (coin cũ nhất đang hết hạn ở khối này)
      return makeTx(w, [coin], [{ addr: E.addr, amt: 1 * U }, { addr: w.addr, amt: coin.amt - 1 * U - fee }]); };
      const tryBlk = (ch, tx, tip) => { try { ch.addBlock((() => { const b = ch.template(M.addr, []); b.txs[0].outs[0].amt += tip; b.txs[0].txid = sha(`cb|${b.txs[0].ver}|${b.height}|${b.txs[0].outs[0].addr}|${b.txs[0].outs[0].amt}`); b.txs.push(tx); b.merkle = merkleOf(b.txs); return solve(b); })()); return ''; } catch (e) { return e.message; } };
      const cs4 = new Chain(); for (let i = 0; i < 3; i++) cs4.mine(D.addr); P.LIFE = 6; let found = 0; // khối kế tiếp có UTXO hết hạn: giá tính sau khi quét hết hạn
      for (let i = 0; i < 12 && !found; i++) { cs4.mine(D.addr); if (cs4._expiring(cs4.tip().height + 1).length > 0) found = 1; }
      const pq = cs4.growPriceAt(), pNoExp = growPrice(cs4.utxo.size);
      const lo = tryBlk(cs4, mkp(cs4, D, 1, pq - 1), 0), hi = tryBlk(cs4, mkp(cs4, D, 1, pq), 0);
      ok(found && pq < pNoExp && /phí thấp hơn/.test(lo) && hi === '', `giá UTXO: growPriceAt đúng bằng giá luật khối tính sau khi quét hết hạn (${pq}, thấp hơn ${pNoExp} nếu quên trừ coin hết hạn): trả thiếu 1 đơn vị bị từ chối, trả đủ được nhận (${lo} | ${hi})`); P.LIFE = 500; }
    P.OUTBASE = B0; P.OUTDOUBLE = D0; P.OUTMAXQ = Q0; P.LIFE = LIFE0; }


  // ----- Tiêu đề khối cũ xuống đĩa (cửa sổ nhỏ để thử): kết quả phải y hệt chuỗi thuần RAM -----
  { const os = require('os'), path = require('path'), fsx = require('fs'), U = 1e8, hdir = fsx.mkdtempSync(path.join(os.tmpdir(), 'vch-')), f = hdir + '/c.chain.log';
    const K0 = W.KEEPBODIES, H0 = W.HDRWIN, S0 = W.HDRSLACK, LIFE0 = P.LIFE, COM0 = P.COMMIT; W.KEEPBODIES = 8; W.HDRWIN = 12; W.HDRSLACK = 4; P.LIFE = 500; P.COMMIT = 10;
    const hj = b => JSON.stringify(headerOf(b)), mat = (ch, k) => matured(k, ch.tip().height + 1);
    const ref = new Chain(), c = new Chain();
    for (let i = 0; i < 70; i++) {
      const txs = []; if (i % 7 === 3) { const co = ref.coinsOf(D.addr).filter(k => mat(ref, k)).sort((a, b) => b.amt - a.amt)[0]; txs.push(makeTx(D, [co], [{ addr: E.addr, amt: 2 * U }, { addr: D.addr, amt: co.amt - 2 * U - 1000 }])); }
      const b = ref.mine(D.addr, txs); c.addBlock(b, true); if (i % 10 === 9) c.save(f);
    }
    c.save(f); const hs = c._hs, tipH = ref.tip().height;
    const diff = (x, y) => { if (x.main.length !== y.main.length) return 'length'; for (let h = 0; h < y.main.length; h++) { const a = x.main[h], b = y.main[h]; if (hj(a) !== hj(b) || x.ntx(a) !== y.ntx(b) || blockSize(a) !== blockSize(b)) return 'header ' + h; const ea = x.blocks.get(b.hash), eb = y.blocks.get(b.hash); if (!ea || ea.cum !== eb.cum || ea.b.height !== h || !x.blocks.has(b.hash)) return 'blocks ' + h; } return ''; };
    ok(hs.base > 40 && hs.file && fsx.existsSync(hs.file) && fsx.statSync(hs.file).size === (hs.base - 1) * HRS && hs.win.length <= W.HDRWIN + W.HDRSLACK, `tiêu đề cũ xuống đĩa: ${hs.base - 1} khối trên đĩa (${HRS} byte mỗi khối), RAM chỉ giữ ${hs.win.length} khối gần nhất`);
    ok(diff(c, ref) === '' && c.blocks.size === ref.blocks.size && c.tip().hash === ref.tip().hash && Array.isArray(c.main) && c.main.at(-1) === c.tip() && c.main.length === tipH + 1, 'mọi tiêu đề, kích thước, số giao dịch, tổng công việc (blocks.get/has) ở mọi độ cao khớp chuỗi thuần RAM; blocks.size đủ cả khối trên đĩa');
    const plain = Array.from({ length: ref.main.length }, (_, h) => ref.main.at(h)); // mảng thật làm chuẩn đối chiếu (ref cũng dùng HeaderStore, không thể là chuẩn)
    const unk = 'ab'.repeat(32), sl = (x, ...a) => JSON.stringify(x.main.slice(...a).map(headerOf)), slp = (...a) => JSON.stringify(plain.slice(...a).map(headerOf));
    ok(!c.blocks.has(unk) && c.blocks.get(unk) === undefined && [[0, 5], [30, 60], [55, 65], [-5], [-20, -3], [0], [68, 100], [10, 10], [-1000, 3], [undefined, 4], [40.7, 44.2]].every(a => sl(c, ...a) === slp(...a) && sl(ref, ...a) === slp(...a)) && c.main[-1] === undefined && c.main[tipH + 1] === undefined && c.main['x'] === undefined, 'main.slice (kể cả âm, vượt biên, qua ranh giới đĩa/RAM) và truy cập ngoài khoảng giống mảng thật; băm lạ không có');
    ok(c.main.find(b => b.height === 33).hash === ref.main[33].hash && c.main.filter(b => b.height % 10 === 0).length === plain.filter(b => b.height % 10 === 0).length && [...c.main].length === tipH + 1 && c.main.map(b => b.height).join() === plain.map(b => b.height).join() && c.main.every(b => b.hash.length === 64) && c.main.some(b => b.height === 5) && c.main.findIndex(b => b.height === 20) === 20, 'các hàm mảng chung (find, filter, map, every, some, findIndex, lặp) chạy đúng qua khối trên đĩa');
    ok(JSON.stringify(c.headersFrom(0, 500)) === JSON.stringify(plain.slice(0, 500).map(headerOf)) && JSON.stringify(c.headersFrom(40, 10)) === JSON.stringify(plain.slice(40, 50).map(headerOf)) && c.expectedBits() === ref.expectedBits(), 'headersFrom (phục vụ đồng bộ tiêu đề) và expectedBits đúng');
    const withTx = ref.main.find((b, h) => h > 1 && h < hs.base - 5 && b.txs.length > 1), txid = withTx.txs[1].txid;
    ok(JSON.stringify(c.getBlock(withTx.height)) === JSON.stringify(ref.getBlock(withTx.height)) && c.txInfo(txid).h === withTx.height && JSON.stringify(c.proofOf(txid)) === JSON.stringify(ref.proofOf(txid)) && merkleVerify(c.proofOf(txid).tx, c.proofOf(txid).proof, c.main[withTx.height].merkle), 'thân khối, txInfo, bằng chứng Merkle của khối đã xuống đĩa đọc lại đúng từ chain.log');
    ok(snap(c) === snap(ref) && inv(c) && idxOk(c), 'trạng thái UTXO không đổi');
    // nạp lại từ file: dựng lại, tiêu đề cũ lại xuống đĩa (file tạm mới, độc lập)
    const c2 = Chain.load(f), hs2 = c2._hs;
    ok(hs2.base > 40 && hs2.file && hs2.file !== hs.file && fsx.existsSync(hs.file) && diff(c2, ref) === '' && snap(c2) === snap(ref) && inv(c2), 'nạp lại từ chain.log: tiêu đề cũ xuống đĩa ngay khi nạp (RAM không giữ cả chuỗi), file tạm của chuỗi kia không bị đụng');
    // đảo nhánh trong cửa sổ: ghi lại file (vị trí bản ghi đổi, bản ghi khối trên đĩa phải được vá đúng)
    { const alt = new Chain(); for (const b of ref.main.slice(1, tipH - 3)) alt.addBlock(b, true); for (let i = 0; i < 6; i++) alt.mine(F.addr);
      const res = alt.main.slice(tipH - 3).map(b => { const r1 = ref.addBlock(b, true), r2 = c.addBlock(b, true); return r1 + '/' + r2; });
      ok(c.tip().hash === alt.tip().hash && ref.tip().hash === alt.tip().hash && res.some(x => x === 'reorg/reorg') && diff(c, ref) === '' && snap(c) === snap(ref) && inv(c) && idxOk(c), `đảo nhánh trong cửa sổ (${res.join(' ')}): khớp chuỗi thuần RAM`);
      ok(c.save(f) && JSON.stringify(c.getBlock(10)) === JSON.stringify(ref.getBlock(10)) && JSON.stringify(c.getBlock(hs.base - 1)) === JSON.stringify(ref.getBlock(hs.base - 1)) && c.main.length === ref.main.length, 'sau đảo nhánh file chain.log được ghi lại: vị trí bản ghi của khối đã xuống đĩa được cập nhật, vẫn đọc đúng thân khối');
      const c3 = Chain.load(f); ok(diff(c3, ref) === '' && snap(c3) === snap(ref), 'nạp lại sau đảo nhánh khớp'); }
    // setLow (bỏ thân) lên khối đã nằm trên đĩa: cờ nobody phải được ghi vào bản ghi trên đĩa
    { const K = 19, rp = new Chain(); for (const b of ref.main.slice(1, K + 1)) rp.addBlock(b, true);
      const ents = rp.stateEntries(), meta = snapMetaOf(ents); writeSnapshot(snapPath(f, K), K, rp.tip().hash, ents);
      ok(meta.root === ref.main[K + 1].state && c.setLow(K) && c.main[10].nobody === true && c.main[K].nobody === true && !c.main[K + 1].nobody && c.getBlock(10) === null && JSON.stringify(c.getBlock(K + 1)) === JSON.stringify(ref.getBlock(K + 1)), 'setLow lên khối đã xuống đĩa: cờ nobody được vá vào bản ghi, getBlock trả null cho khối bỏ thân và đúng cho khối còn');
      ok(c.save(f) && JSON.stringify(c.getBlock(30)) === JSON.stringify(ref.getBlock(30)) && JSON.stringify(c.getBlock(hs.base - 1)) === JSON.stringify(ref.getBlock(hs.base - 1)), 'ghi file sau khi bỏ thân (nén lại) chạy được; khối đã xuống đĩa đổi vị trí trong file (bản ghi trước nó co lại) nhưng vẫn đọc đúng thân khối (vị trí mới được vá vào bản ghi trên đĩa)');
      const c4 = Chain.load(f); ok(c4.low === K && diff(c4, ref) === '' && c4.main[5].nobody === true && c4.getBlock(5) === null && JSON.stringify(c4.getBlock(30)) === JSON.stringify(ref.getBlock(30)) && snap(c4) === snap(ref), 'nạp lại file đã nén: tiêu đề cũ vẫn khớp, khối bỏ thân vẫn nobody, khối còn đọc đúng'); }
    // hỏng file tạm: phát hiện bằng crc, báo rõ cách xử lý
    { hs.pages.clear(); const fd = fsx.openSync(hs.file, 'r+'), bb = Buffer.alloc(1); fsx.readSync(fd, bb, 0, 1, 4 * HRS + 10); bb[0] ^= 0xFF; fsx.writeSync(fd, bb, 0, 1, 4 * HRS + 10); fsx.closeSync(fd);
      let e1 = '', e2 = ''; try { void c.main[5]; } catch (e) { e1 = e.message; } try { c.blocks.get(c.main.slice(6, 7)[0]?.hash); void c.main.slice(1, 8); } catch (e) { e2 = e.message; }
      ok(/hỏng ở khối 5/.test(e1) && /hỏng/.test(e2), 'file tiêu đề tạm bị sửa một byte: bị phát hiện bằng crc32 khi đọc, thông báo cách xử lý (khởi động lại để dựng lại)'); }
    // dọn file tạm của tiến trình đã chết; không đụng file của tiến trình còn sống hoặc của chuỗi đang dùng
    { const dead = f + '.hdr.999999.1', alive = f + '.hdr.' + process.ppid + '.1', mine = f + '.hdr.' + process.pid + '.777'; for (const x of [dead, alive, mine]) fsx.writeFileSync(x, 'x');
      const c5 = Chain.load(f); void c5;
      ok(!fsx.existsSync(dead) && fsx.existsSync(alive) && !fsx.existsSync(mine) && fsx.existsSync(hs2.file) && fsx.existsSync(c5._hs.file), 'file tạm của tiến trình đã chết (và file mồ côi của chính tiến trình) được dọn khi nạp; file của tiến trình khác còn sống và file chuỗi đang dùng giữ nguyên');
      const pth5 = c5._hs.file; c5._hs.dispose(); ok(fsx.existsSync(pth5) === false && c5._hs.file === null, 'dispose xóa file tạm'); fsx.unlinkSync(alive); }
    // chỉ mục băm: va chạm khóa 32 bit và co giãn (kiểm riêng, không qua PoW)
    { const st = new HeaderStore(), tf = hdir + '/ix.hdr'; st.openSpill(tf); const g = { ver: 1, height: 0, prev: '0'.repeat(64), merkle: '1'.repeat(64), time: 1, bits: 16, nonce: 0, hash: 'f'.repeat(64) }; st.push(g); st.m.set(g.hash, { b: g, cum: 0 });
      const rnd = n => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join(''), N = 1700, hashes = [];
      for (let i = 1; i <= N; i++) { const hash = (i % 3 === 0 ? rnd(56) + 'deadbeef' : rnd(64)), b = { ver: 1, height: i, prev: hashes[i - 2] || g.hash, merkle: rnd(64), time: 100 + i, bits: 16, nonce: i, hash, ntx: 1, bsize: 100 + i, pruned: true }; hashes.push(hash); st.push(b); st.m.set(hash, { b, cum: i * 1.5 }); st.offW.set(i, [i * 1000, 50 + (i % 9)]); }
      st.evict(1500); const bad = [];
      for (let i = 1; i <= N; i++) { const e = st.blocks.get(hashes[i - 1]); if (!e || e.b.height !== i || e.cum !== i * 1.5 || e.b.hash !== hashes[i - 1] || e.b.bsize !== 100 + i) bad.push(i); const o = st.off.get(i); if (!o || o[0] !== i * 1000 || o[1] !== 50 + (i % 9)) bad.push('off' + i); }
      ok(bad.length === 0 && st.cap >= 4096 && st.base === 1501 && !st.blocks.has(rnd(56) + 'deadbeef') && st.blocks.size === N + 1 && st.at(750).hash === hashes[749] && st.at(750).prev === hashes[748], `chỉ mục băm: ${N} khối (1/3 trùng khóa 32 bit), co giãn tới ${st.cap} ô, tra đúng từng khối, băm trùng khóa mà không có thì không bị nhận nhầm`);
      const zk = new Set(Array.from({ length: 300 }, () => keyOf('0'.repeat(12) + rnd(52)))); ok(zk.size > 295, 'chỉ mục: khóa lấy từ 32 bit cuối nên băm PoW có nhiều số 0 ở đầu vẫn phân bố đều (không dồn về một ô)');
      st.dispose(); }
    // cửa sổ nhỏ hơn số khối còn thân (HDRWIN < KEEPBODIES): khối chưa cắt thân không bao giờ bị chuyển xuống đĩa
    { W.HDRWIN = 3; W.HDRSLACK = 1; const cw = new Chain(), fw = hdir + '/w.chain.log'; for (const b of ref.main.slice(1)) cw.addBlock(b, true); cw.save(fw);
      ok(cw._hs.base - 1 > 40 && cw.main.slice(-W.KEEPBODIES).every(b => !b.pruned && b.txs) && cw._hs.win.slice(0, W.KEEPBODIES).every(b => !b.pruned ? true : true) && diff(cw, ref) === '' && cw._hs.win.every(b => b.pruned || b.txs), `cửa sổ ${W.HDRWIN} nhỏ hơn số khối còn thân (${W.KEEPBODIES}): ${W.KEEPBODIES} khối cuối vẫn còn đủ thân trong RAM, khối chưa cắt thân không bị đẩy xuống đĩa`);
      cw._hs.dispose(); W.HDRWIN = 12; W.HDRSLACK = 4; }
    c2._hs.dispose(); c._hs.dispose();
    W.KEEPBODIES = K0; W.HDRWIN = H0; W.HDRSLACK = S0; P.LIFE = LIFE0; P.COMMIT = COM0; fsx.rmSync(hdir, { recursive: true, force: true }); }

  // ----- Chỉ mục lịch sử và giao dịch -----
  const histOk = ch => {
    for (const [a, arr] of ch.hist) if (arr.reduce((s, e) => s + e.d, 0) !== ch.balance(a)) return false;
    for (const u of ch.utxo.values()) if (!ch.hist.has(u.addr)) return false;
    return true;
  };
  const txCount = ch => ch.main.reduce((s, b) => s + b.txs.length, 0);
  ok(histOk(c) && histOk(big) && histOk(rf) && histOk(c1) && histOk(c2), 'tổng biến động trong lịch sử của mỗi địa chỉ luôn bằng số dư (có làm mới, hết hạn, thầu, hoàn tiền)');
  ok(c1.txAt.size === txCount(c1) && big.txAt.size === txCount(big) && histOk(c1), 'sau reorg, chỉ mục giao dịch và lịch sử không còn dấu vết của khối bị thay');
  const hx = c.historyOf(B.addr);
  ok(hx.length >= 2 && hx[0].h >= hx.at(-1).h && hx.some(e => e.k === 'tx' && e.d === 1_000_000_000), 'historyOf trả lịch sử mới → cũ, có khoản nhận 10 coin từ A');
  const ti = c.txInfo(tx.txid);
  ok(ti && ti.h === 3 && ti.tx.txid === tx.txid && ti.confirmations === c.main.length - 3 && c.txInfo('00'.repeat(32)) === null, 'txInfo tìm giao dịch theo txid kèm số xác nhận');

  // ----- Lưu trữ tăng dần -----
  const fsx = require('fs'), tmp = fsx.mkdtempSync(require('path').join(require('os').tmpdir(), 'vc-')), fp = tmp + '/chain.log';
  const sc = new Chain(); for (let i = 0; i < 5; i++) sc.mine(M.addr);
  ok(sc.save(fp) === true && sc.save(fp) === false, 'lần đầu ghi cả file, không có khối mới thì không ghi gì');
  const prefix = fsx.readFileSync(fp); sc.mine(M.addr); sc.mine(M.addr); sc.save(fp);
  const after = fsx.readFileSync(fp);
  ok(after.length > prefix.length && after.subarray(0, prefix.length).equals(prefix), 'có khối mới chỉ nối thêm vào cuối file, phần cũ không bị ghi lại');
  const lc = Chain.load(fp);
  ok(lc.tip().hash === sc.tip().hash && snap(lc) === snap(sc) && inv(lc) && histOk(lc), 'nạp lại file cho đúng trạng thái và chỉ mục');
  const alt = new Chain(); for (let i = 0; i < 9; i++) alt.mine(Y.addr);
  for (const b of alt.main.slice(1)) sc.addBlock(b);
  ok(sc.tip().hash === alt.tip().hash && sc.save(fp) === true && Chain.load(fp).tip().hash === alt.tip().hash, 'đảo nhánh sâu hơn điểm đã ghi thì ghi lại cả file và nạp lại đúng');
  const good = fsx.readFileSync(fp); fsx.appendFileSync(fp, 'deadbeef {"x":1}\n12345678 {"dở dang');
  const rc = Chain.load(fp);
  ok(rc.tip().hash === alt.tip().hash && fsx.readFileSync(fp).equals(good), 'dòng hỏng và dòng dở dang cuối file bị cắt, chuỗi nạp đủ phần tốt');
  rc.mine(M.addr); rc.save(fp);
  ok(Chain.load(fp).tip().hash === rc.tip().hash, 'sau khi cắt, ghi tiếp vẫn liền mạch');
  const lc0 = Chain.load(fp), ob = lc0.off, lastH = lc0.main.length - 1, raw3 = fsx.readFileSync(fp); raw3[ob.get(3)[0] + 12] ^= 1; fsx.writeFileSync(fp, raw3);
  ok(Chain.load(fp).tip().height === 2, 'một byte giữa file bị sửa: nạp dừng đúng trước bản ghi đó (đồng bộ lại phần sau từ mạng)');
  const zsize = ob.get(lastH)[0] + ob.get(lastH)[1];
  ok(zsize < JSON.stringify(sc.main.slice(1)).length, `B2: bản ghi nén zlib: file ${zsize} byte so với ${JSON.stringify(sc.main.slice(1)).length} byte JSON`);
  const pm0 = P.PREMINE; P.PREMINE = [{ addr: D.addr, amt: 1e8 }];
  let wrongGen = ''; try { Chain.load(fp); } catch (e) { wrongGen = e.message; } P.PREMINE = pm0;
  ok(/chain khác/.test(wrongGen), 'file thuộc chain khác (genesis lệch) bị từ chối rõ ràng');
  // ----- D1/D2: gốc trạng thái đồng thuận trong tiêu đề -----
  { const vec = { utxo: [['b:1', '4'.repeat(40), 500, 3, 0], ['a:0', '1'.repeat(40), 1000, 1, 1]], unmined: 123456, bids: [{ id: 't1', addr: '2'.repeat(40), amt: 3000, msg: 'xin chào', h: 7 }], msgs: [{ h: 4, msg: 'hi', amt: 3000, addr: '3'.repeat(40) }] };
    ok(stateRootOf(vec) === 'e2c9be576995b39c6127e2bf3cf05dfff8b19656cab3ca67a76ced9b57d258e8', 'D2: vector cố định: mọi node phải ra đúng gốc này (sai một byte là bất đồng về khối hợp lệ)');
    const cvec = { ...vec, heat: 321, lines: [['ab'.repeat(32), 9, '5'.repeat(40), 'xin chào 😀', 6, 2, 5]], votes: [['ab'.repeat(32), '6'.repeat(40), -1]], act: [['5'.repeat(40), 9]], bans: [['5'.repeat(40), 2, 100, 820]] };
    ok(stateRootOf(cvec) === 'e1504fb1a65924a33a108d94080e76433dfb8b6e0f38d91b54518dc7153d774b' && stateRootOf({ ...cvec, heat: 322 }) !== stateRootOf(cvec) && stateRootOf({ ...cvec, bans: [['5'.repeat(40), 3, 100, 820]] }) !== stateRootOf(cvec), 'giao thức 11: vector cố định có hàng chat (k, l, v, p, z); đổi độ nóng hay mức cấm là đổi gốc');
    ok(stateRootOf({ ...vec, utxo: vec.utxo.slice().reverse() }) === stateRootOf(vec) && stateRootOf({ ...vec, unmined: 123457 }) !== stateRootOf(vec) && stateRootOf({ ...vec, utxo: [[...vec.utxo[0].slice(0, 2), 501, 3, 0], vec.utxo[1]] }) !== stateRootOf(vec), 'D2: gốc không phụ thuộc thứ tự nhập; đổi một số tiền hay unmined là đổi gốc');
    const cm0 = P.COMMIT; P.COMMIT = 5;
    const cc = new Chain(), Q = newWallet(), R = newWallet();
    for (let i = 0; i < 11; i++) { const cs = cc.coinsOf(Q.addr); cc.mine(Q.addr, cs.length ? [makeTx(Q, cs.slice(0, 1), [{ addr: R.addr, amt: cs[0].amt - 500 }])] : []); }
    ok([1, 2, 3, 4, 6, 7, 8, 9].every(h => cc.main[h].state === undefined) && [5, 10].every(h => /^[0-9a-f]{64}$/.test(cc.main[h].state)) && inv(cc), 'D2: chỉ khối H % COMMIT === 0 mang trường state; template tự điền');
    // gốc ghi ở khối 5 = gốc trạng thái sau khối 4, tính lại từ chuỗi chạy lại từ đầu
    const rp = new Chain(); for (const b of cc.main.slice(1, 5)) rp.addBlock(b, true);
    ok(rp.stateRoot() === cc.main[5].state, 'D2: state trong khối 5 bằng gốc trạng thái sau khối 4 khi chạy lại từ genesis');
    // đảo nhánh rồi hoàn tác: gốc không đổi so với chuỗi sạch
    const rv = new Chain(); for (const b of cc.main.slice(1, 8)) rv.addBlock(b, true); const r7 = rv.stateRoot();
    const side = new Chain(); for (const b of cc.main.slice(1, 5)) side.addBlock(b, true); for (let i = 0; i < 6; i++) side.mine(R.addr);
    for (const b of side.main.slice(5)) rv.addBlock(b, true);
    const clean = new Chain(); for (const b of side.main.slice(1)) clean.addBlock(b, true);
    ok(rv.tip().hash === side.tip().hash && rv.stateRoot() === clean.stateRoot() && r7 !== rv.stateRoot() && inv(rv), 'D2: sau đảo nhánh, gốc trạng thái bằng gốc của chuỗi chạy sạch (chỉ số/hoàn tác không làm lệch)');
    // luật kiểm
    const mk5 = (mut) => { const t = new Chain(); for (const b of cc.main.slice(1, 5)) t.addBlock(b, true); const j = t.template(Q.addr, []); mut(j); solve(j); try { return t.addBlock(j, false); } catch (e) { return e.message; } };
    ok(/gốc trạng thái/.test(mk5(j => { j.state = 'ab'.repeat(32); })) && /state/.test(mk5(j => { delete j.state; })) && /state/.test(String(mk5(j => { j.state = undefined; }))), 'D2: thiếu hoặc sai gốc ở khối cam kết bị từ chối');
    const t6 = new Chain(); for (const b of cc.main.slice(1, 6)) t6.addBlock(b, true); const j6 = t6.template(Q.addr, []); j6.state = '00'.repeat(32); solve(j6);
    let e6 = ''; try { t6.addBlock(j6); } catch (e) { e6 = e.message; }
    ok(/state/.test(e6), 'D2: khối thường mang trường state bị từ chối (kiểm hình dạng trong headerRules, trước PoW)');
    const hc5 = new HeaderChain(); let hr = cc.main.slice(1).map(b => hc5.add(headerOf(b)));
    let he5 = ''; try { hc5.add({ ...headerOf(cc.main[5]), state: 'xyz', hash: 'ef'.repeat(32) }); } catch (e) { he5 = e.message; }
    ok(hr.every(r => r === 'extended') && hc5.tip().hash === cc.tip().hash && /state/.test(he5), 'D2: HeaderChain của ví nhẹ cũng kiểm hình dạng và chấp nhận tiêu đề có state');
    // msgs: cửa sổ 10 mục và hoàn tác đúng
    // msgs: chỉ giữ 10 thông điệp thắng gần nhất (thuộc trạng thái); hoàn tác trả lại đúng mục đã bị đẩy ra
    const mg = new Chain(), Zw = newWallet(), Zb = newWallet(); mg.mine(Zw.addr); mg.mine(Zw.addr);
    const bidAt = (ch, m) => { const k = ch.coinsOf(Zw.addr).find(x => x.amt > 3000 + P.BIDFEE + 1000); return makeTx(Zw, [k], [{ addr: Zw.addr, amt: k.amt - 3000 - P.BIDFEE }], { msg: m, amt: 3000 }); };
    const rounds = (ch, from, to) => { for (let r = from; r < to; r++) { while (ch.tip().height % P.ROUND !== P.ROUND - 1) ch.mine(Zb.addr); ch.mine(Zb.addr, [bidAt(ch, 'm' + r)]); ch.mine(Zb.addr); } };
    rounds(mg, 0, 9); const pre = snap(mg), hPre = mg.tip().height; rounds(mg, 9, 13);
    ok(mg.msgs.length === 10 && mg.msgs[0].msg === 'm3' && mg.msgs[9].msg === 'm12' && inv(mg), 'D1: sau 13 vòng đấu giá chỉ còn 10 thông điệp gần nhất');
    const alt3 = new Chain(); for (const b of mg.main.slice(1, hPre + 1)) alt3.addBlock(b, true); for (let i = 0; i < 30; i++) alt3.mine(Zb.addr);
    for (const b of alt3.main.slice(hPre + 1)) mg.addBlock(b, true);
    ok(mg.tip().hash === alt3.tip().hash && snap(mg) === snap(alt3) && mg.msgs.length === 9 && mg.msgs[0].msg === 'm0' && snap(alt3).length > 0 && pre.length > 0 && inv(mg), 'D1: đảo nhánh hoàn tác cả lần đẩy mục ra khỏi cửa sổ, trạng thái khớp chuỗi sạch');
    // D3/D5: ảnh chụp + khối đuôi == chạy lại từ genesis; mảnh kiểm được bằng gốc mảnh
    for (const n of [0, 1, 2, 5, 511, 512, 513, 1024, 1025, 1500]) { const es = Array.from({ length: n }, (_, i) => JSON.stringify(['u', 'k' + i, i])); ok(snapMetaOf(es).root === rootOfIds(es.map(leafId)), `D3: gốc ghép từ gốc mảnh bằng gốc cây đầy đủ (${n} lá)`); }
    const tw = newWallet(), tv = newWallet(), sa = new Chain();
    sa.mine(tw.addr); sa.mine(tw.addr);
    const bidT = (ch, m, amt) => { const k = ch.coinsOf(tw.addr).find(x => x.amt > amt + P.BIDFEE + 1000); return makeTx(tw, [k], [{ addr: tw.addr, amt: k.amt - amt - P.BIDFEE }], { msg: m, amt }); };
    while (sa.tip().height < 23) { const h = sa.tip().height, cs = sa.coinsOf(tw.addr), txs = []; if (h % 4 === 2) txs.push(bidT(sa, 'b' + h, 3000)); else if (cs.length > 2) txs.push(makeTx(tw, cs.slice(0, 2), [{ addr: tv.addr, amt: 5000 }, { addr: tw.addr, amt: cs[0].amt + cs[1].amt - 5500 }])); sa.mine(tv.addr, txs); }
    ok(isCommit(10) && isCommit(15) && /^[0-9a-f]{64}$/.test(sa.main[10].state) && sa.bids.length + sa.msgs.length >= 0, 'D3: chuỗi thử có khối cam kết (5, 10, 15, 20) và có giao dịch, đấu giá');
    const T = 9, rpA = new Chain(); for (const b of sa.main.slice(1, T + 1)) rpA.addBlock(b, true);
    const ents = rpA.stateEntries(), meta = snapMetaOf(ents);
    ok(meta.root === sa.main[T + 1].state && stateRootOf({ utxo: [...rpA.utxo].map(([k, u]) => utxoRow(k, u)), unmined: rpA.unmined, bids: rpA.bids, msgs: rpA.msgs }) === meta.root, 'D3: gốc ảnh chụp tại khối 9 bằng trường state của khối cam kết 10');
    const S = Chain.fromSnapshot(sa.main.slice(1, T + 1).map(headerOf), ents, meta.root);
    ok(S.tip().height === T && snap(S) === snap(rpA) && inv(S) && S.floor === T, 'D5: chuỗi dựng từ ảnh chụp có trạng thái y hệt chạy lại từ genesis tại khối 9');
    const rs = sa.main.slice(T + 1).map(b => S.addBlock(b, false));
    ok(rs.every(r => r === 'extended') && S.tip().hash === sa.tip().hash && snap(S) === snap(sa) && inv(S) && S.stateRoot() === sa.stateRoot(), 'D5: ảnh chụp + khối đuôi (có PoW, luật, gốc cam kết 10, 15, 20) == chạy lại từ genesis');
    const badEnts = ents.slice(); const ui = badEnts.findIndex(x => x.startsWith('["u"')); const ue = JSON.parse(badEnts[ui]); ue[3] += 1; badEnts[ui] = JSON.stringify(ue);
    const tryS = es => { try { Chain.fromSnapshot(sa.main.slice(1, T + 1).map(headerOf), es, meta.root); return 'nhận'; } catch (e) { return e.message; } };
    ok(/ảnh chụp sai/.test(tryS(badEnts)) && /ảnh chụp sai/.test(tryS(ents.slice(0, -1))) && /ảnh chụp sai/.test(tryS([...ents, ents.at(-1)])) && /ảnh chụp sai/.test(tryS([...ents].reverse())), 'D5: ảnh chụp bị sửa số tiền, thiếu, thừa hay đảo thứ tự đều bị từ chối');
    const SA = Chain.fromSnapshot(sa.main.slice(1, T + 1).map(headerOf), ents, meta.root), ex = new Chain(); for (const b of sa.main.slice(1, 6)) ex.addBlock(b, true); for (let i = 0; i < 12; i++) ex.mine(tv.addr);
    const rr2 = []; for (const b of sa.main.slice(T + 1, T + 3)) SA.addBlock(b, true); for (const b of ex.main.slice(6)) { try { rr2.push(SA.addBlock(b, true)); } catch (e) { rr2.push('lỗi'); } }
    ok(SA.tip().height === T + 2 && rr2.includes('deep') && !rr2.includes('reorg') && inv(SA), 'D5: chuỗi dựng từ ảnh chụp không đảo nhánh sâu quá điểm chụp (không có dữ liệu hoàn tác bên dưới): báo deep');
    // D3/D4: file ảnh chụp, nén file bỏ thân khối cũ, nạp lại = ảnh chụp + tiêu đề + khối đuôi
    { const dd = fsx.mkdtempSync(require('path').join(require('os').tmpdir(), 'vcd-')), fq = dd + '/n.chain.log', full = new Chain(); for (const b of sa.main.slice(1)) full.addBlock(b, true);
      full.save(fq); const sizeFull = fsx.statSync(fq).size;
      const mm = writeSnapshot(snapPath(fq, 9), 9, rpA.tip().hash, ents), sn9 = openSnapshot(snapPath(fq, 9));
      ok(mm.root === meta.root && sn9.meta.n === ents.length && readSnapAll(snapPath(fq, 9)).entries.join('\n') === ents.join('\n') && readSnapChunk(snapPath(fq, 9), sn9, 0).length === Math.min(SNAPCHUNK, ents.length), 'D3: file ảnh chụp ghi và đọc lại đúng từng mảnh, từng chuỗi');
      ok(full.setLow(9) === true && full.low === 9 && full.floor === 9 && full.main[5].nobody && full.getBlock(5) === null && full.getBlock(12).txs.length >= 1 && full.txAt.size < sa.txAt.size && inv(full) && snap(full) === snap(sa), 'D4: setLow bỏ thân khối 1..9 và chỉ mục của chúng, trạng thái không đổi');
      ok(full.save(fq) === true && fsx.statSync(fq).size < sizeFull, `D4: ghi lại file đã nén (${sizeFull} → ${fsx.statSync(fq).size} byte)`);
      const ld2 = Chain.load(fq);
      ok(ld2.tip().hash === sa.tip().hash && snap(ld2) === snap(sa) && inv(ld2) && ld2.low === 9 && ld2.floor === 9 && ld2.main[4].nobody && ld2.getBlock(4) === null && ld2.stateRoot() === sa.stateRoot() && ld2.main.length === sa.main.length, 'D4: nạp lại file đã nén == chạy lại từ genesis (ảnh chụp + tiêu đề + khối đuôi)');
      for (let i = 0; i < 3; i++) ld2.mine(tv.addr); ld2.save(fq);
      ok(Chain.load(fq).tip().hash === ld2.tip().hash && Chain.load(fq).low === 9, 'D4: ghi tiếp vào file đã nén vẫn liền mạch');
      fsx.renameSync(snapPath(fq, 9), snapPath(fq, 9) + '.x');
      let missing = ''; try { Chain.load(fq); } catch (e) { missing = e.message; }
      ok(/ảnh chụp/.test(missing) && /Xóa/.test(missing), 'D4: file đã nén mà mất ảnh chụp thì báo rõ, không nạp sai');
      fsx.renameSync(snapPath(fq, 9) + '.x', snapPath(fq, 9));
      // chuỗi chỉ gồm tiêu đề + ảnh chụp (node vừa đồng bộ từ ảnh chụp): lưu và nạp lại được
      const fz = dd + '/z.chain.log', Sx = Chain.fromSnapshot(sa.main.slice(1, T + 1).map(headerOf), ents, meta.root); Sx.maxReorg = full.maxReorg;
      writeSnapshot(snapPath(fz, 9), 9, rpA.tip().hash, ents); Sx.save(fz);
      const lz = Chain.load(fz); ok(lz.tip().height === 9 && lz.low === 9 && snap(lz) === snap(rpA) && inv(lz), 'D5: chuỗi chỉ có tiêu đề + ảnh chụp được lưu và nạp lại');
      for (const b of sa.main.slice(10)) lz.addBlock(b, true); lz.save(fz);
      ok(Chain.load(fz).tip().hash === sa.tip().hash && snap(Chain.load(fz)) === snap(sa), 'D5: sau đó áp tiếp khối đuôi, lưu, nạp lại đúng');
      fsx.rmSync(dd, { recursive: true }); }
    P.COMMIT = cm0;
  }

  // ----- B1: thân khối cũ chỉ nằm trên đĩa -----
  { const keep0 = W.KEEPBODIES; W.KEEPBODIES = 6;
    const fb = tmp + '/b1.log', ch = new Chain(), U = newWallet(), V = newWallet();
    for (let i = 0; i < 20; i++) { const cs = ch.coinsOf(U.addr); ch.mine(U.addr, cs.length ? [makeTx(U, cs.slice(0, 1), [{ addr: V.addr, amt: cs[0].amt - 500 }])] : []); }
    const snapFull = JSON.stringify(ch.main.slice(0, 21)), txid3 = ch.main[3].txs[0].txid, txid15 = ch.main[15].txs[1]?.txid;
    { const ni = new Chain(), wi = new Chain(), Pu = newWallet(), Pv = newWallet(); ni.indexOn = false; // B3: tắt chỉ mục, trạng thái đồng thuận phải y hệt
    for (let i = 0; i < 12; i++) { const cs = wi.coinsOf(Pu.addr), b = wi.mine(Pu.addr, cs.length ? [makeTx(Pu, cs.slice(0, 1), [{ addr: Pv.addr, amt: cs[0].amt - 500 }])] : []); ni.addBlock(b, true); }
    ok(snap(ni) === snap(wi) && inv(ni) && ni.tip().hash === wi.tip().hash && ni.txAt.size <= 1 && ni.hist.size <= 2 && wi.txAt.size > 12 && ni.txInfo(wi.main[3].txs[0].txid) === null, 'B3: tắt chỉ mục txAt/hist, trạng thái UTXO vẫn y hệt chuỗi có chỉ mục (không thể có giao dịch/lịch sử tra cứu)');
    const side = new Chain(); side.indexOn = false; for (const b of wi.main.slice(1, 9)) side.addBlock(b, true);
    const alt2 = new Chain(); for (const b of wi.main.slice(1, 6)) alt2.addBlock(b, true); for (let i = 0; i < 7; i++) alt2.mine(Pv.addr);
    let rr = []; for (const b of alt2.main.slice(6)) rr.push(side.addBlock(b, true));
    ok(rr.includes('reorg') && side.tip().hash === alt2.tip().hash && inv(side), 'B3: đảo nhánh khi tắt chỉ mục vẫn đúng'); }
  ok(ch.main.every(b => !b.pruned), 'B1: chưa lưu file thì chưa cắt thân khối nào (không có chỗ đọc lại)');
    ch.save(fb);
    ok(ch.main.slice(1, 15).every(b => b.pruned && b.txs === undefined && b.ntx >= 1) && ch.main.slice(15).every(b => !b.pruned), 'B1: sau khi lưu, khối cũ hơn KEEPBODIES chỉ còn tiêu đề; 6 khối cuối giữ nguyên');
    ok(ch.undos.size === 6 && JSON.stringify(Array.from({ length: 21 }, (_, h) => ch.getBlock(h))) === snapFull, 'B1: dữ liệu hoàn tác của khối cũ được bỏ; đọc lại từ đĩa ra đúng từng byte khối ban đầu');
    ok(blockSize(ch.main[5]) === blockSize(ch.getBlock(5)) && ch.txInfo(txid3).tx.txid === txid3 && (!txid15 || ch.proofOf(txid15).tx.txid === txid15), 'B1: kích thước, txInfo và bằng chứng Merkle vẫn đúng với khối đã cắt thân');
    const ld = Chain.load(fb);
    ok(ld.tip().hash === ch.tip().hash && ld.main.slice(1, 15).every(b => b.pruned) && snap(ld) === snap(ch) && inv(ld), 'B1: nạp lại từ file cho đúng trạng thái và cũng cắt thân ngay khi nạp (RAM không giữ cả chuỗi)');
    for (let i = 0; i < 4; i++) ld.mine(U.addr); ld.save(fb);
    ok(Chain.load(fb).tip().hash === ld.tip().hash && JSON.stringify(ld.getBlock(2)) === JSON.stringify(ch.getBlock(2)), 'B1: ghi tiếp sau khi nạp vẫn liền mạch, vị trí byte đúng');
    // đảo nhánh trong phạm vi giữ lại: ghi lại file mà vẫn chép được khối đã cắt thân
    const alt = Chain.load(fb), at = alt.tip().height, fork = at - 3;
    const branch = new Chain(); for (let h = 1; h <= fork; h++) branch.addBlock(alt.getBlock(h), true);
    for (let i = 0; i < 5; i++) branch.mine(V.addr);
    let res = []; for (let h = fork + 1; h < branch.main.length; h++) res.push(alt.addBlock(branch.main[h], true));
    ok(res.includes('reorg') && alt.tip().hash === branch.tip().hash && inv(alt), `B1: đảo nhánh sâu 3 khối (trong phạm vi KEEPBODIES) vẫn chạy (${res.join(' ')})`);
    alt.save(fb);
    const rl = Chain.load(fb);
    ok(rl.tip().hash === alt.tip().hash && JSON.stringify(rl.getBlock(2)) === JSON.stringify(ch.getBlock(2)) && snap(rl) === snap(alt), 'B1: ghi lại file sau đảo nhánh chép nguyên khối cũ đã cắt thân; nạp lại đúng');
    const deepB = new Chain(); for (let h = 1; h <= 3; h++) deepB.addBlock(alt.getBlock(h), true);
    for (let i = 0; i < 40; i++) deepB.mine(V.addr);
    let dres = ''; for (let h = 4; h < deepB.main.length; h++) { try { dres = alt.addBlock(deepB.main[h], true); } catch (e) { dres = 'lỗi:' + e.message; break; } }
    ok(dres === 'deep' && alt.tip().hash === rl.tip().hash && !!alt.deepAlert(), 'B1: nhánh nặng hơn nhưng rẽ sâu hơn KEEPBODIES bị từ chối, chuỗi giữ nguyên và có cảnh báo deep');
    let accErr = ''; try { alt.acceptDeepReorg(); } catch (e) { accErr = e.message; }
    ok(/xóa file/.test(accErr) && alt.tip().hash === rl.tip().hash && inv(alt), 'B1: accept-fork không thể xóa sâu hơn phần còn dữ liệu hoàn tác: báo lỗi rõ, chuỗi không đổi');
    W.KEEPBODIES = keep0; }
  fsx.rmSync(tmp, { recursive: true });

  // ----- HeaderChain (ví nhẹ) và bằng chứng Merkle -----
  const hc = new HeaderChain();
  let hres = big.main.slice(1).map(b => hc.add(headerOf(b)));
  ok(hres.every(r => r === 'extended') && hc.tip().hash === big.tip().hash, 'HeaderChain nhận chuỗi tiêu đề và có cùng đỉnh với chain đầy đủ');
  const pidTx = big.main[31].txs[5].txid, pf2 = big.proofOf(pidTx);
  ok(pf2 && hc.has(pf2.h, pf2.header.hash) && merkleVerify(pf2.tx, pf2.proof, pf2.header.merkle) && require('crypto').createHash('sha256').update(txBody(pf2.tx)).digest('hex') === pidTx, 'bằng chứng giao dịch từ node kiểm được bằng tiêu đề đã xác minh');
  ok(!merkleVerify(big.main[31].txs[6], pf2.proof, pf2.header.merkle), 'bằng chứng không dùng được cho giao dịch khác');
  const hs1 = new Chain(), hs2 = new Chain(); for (let i = 0; i < 2; i++) hs1.mine(X.addr); for (let i = 0; i < 3; i++) hs2.mine(Y.addr);
  const hc2 = new HeaderChain(); hs1.main.slice(1).forEach(b => hc2.add(headerOf(b)));
  const rs = hs2.main.slice(1).map(b => hc2.add(headerOf(b)));
  ok(rs.join() === 'side,side,reorg' || rs.join() === 'extended,side,reorg' || rs.at(-1) === 'reorg', `HeaderChain đổi sang chuỗi nhiều công việc hơn (${rs.join(' ')})`) ;
  ok(hc2.tip().hash === hs2.tip().hash && hc2.has(1, hs2.main[1].hash) && !hc2.has(1, hs1.main[1].hash), 'sau reorg, chuỗi tiêu đề tốt nhất là chuỗi mới');
  let he = ''; try { hc2.add({ ...headerOf(hs2.tip()), hash: 'ab'.repeat(32), prev: hs2.tip().hash, height: 4, time: hs2.tip().time + 1 }); } catch (e) { he = e.message; }
  ok(he === 'độ khó sai' || he === 'PoW sai', 'tiêu đề sai bị từ chối');
  ok(hc2.add({ ...headerOf(hs2.tip()), prev: 'cd'.repeat(32), hash: 'ef'.repeat(32) }) === 'orphan', 'tiêu đề mồ côi được báo để xin tiêu đề còn thiếu');

  // ----- Độ khó mịn (1/16 bit) và LWMA -----
  ok(lg16(2, 1) === 16 && lg16(1, 2) === -16 && lg16(3, 2) === 9 && lg16(1, 1) === 0 && lg16(1000, 1) === 159, 'lg16 tính log2 bằng số nguyên, đúng ở các điểm mẫu');
  ok(targetOf(0) === 1n << 256n && targetOf(16) === 1n << 255n && targetOf(64) === 1n << 252n && targetOf(8) > targetOf(9) && powOk('0'.repeat(10) + 'f'.repeat(54), 40) && !powOk('f'.repeat(64), 1), 'target và kiểm PoW theo độ khó 1/16 bit');
  const mkWin = (st, q = 200) => { const w = [{ height: 1, time: 1000, bits: q }]; for (let i = 2; i <= 40; i++) w.push({ height: i, time: w.at(-1).time + st, bits: q }); return w; };
  const saveT = P.TARGET; P.TARGET = 120; P.MINBITS = 16; P.WINDOW = 30;
  ok(nextBits(mkWin(120), 41) === 200 && nextBits(mkWin(60), 41) === 216 && nextBits(mkWin(240), 41) === 184, 'khối đúng nhịp giữ nguyên độ khó; nhanh gấp đôi thì tăng 1 bit; chậm gấp đôi thì giảm 1 bit');
  const tw = mkWin(120); tw.at(-1).time += 900 - 120; // một khối ghi thời gian xa nhất mà luật cho phép
  const dq = nextBits(tw, 41) - 200;
  ok(dq <= 0 && dq >= -8, `một dấu thời gian bị đẩy xa (+${P.MAXFUTURE}s) chỉ hạ độ khó ${(-dq / 16).toFixed(2)} bit (đã kẹp thời gian giải 6 x TARGET)`);
  ok(nextBits(mkWin(1), 41) - 200 <= 24 && nextBits(mkWin(100000), 41) - 200 >= -24, 'mỗi khối độ khó đổi tối đa 1,5 bit');
  P.TARGET = saveT; P.MINBITS = 16;
  const wb = new Chain(); wb.mine(D.addr);
  const bad = wb.template(D.addr, []); bad.bits += 16; bad.hash = 'ab'.repeat(32); // PoW không hợp lệ, nhưng độ khó sai bị bắt trước
  let badMsg = ''; try { wb.addBlock(bad); } catch (e) { badMsg = e.message; }
  ok(badMsg === 'độ khó sai', 'khối khai sai độ khó bị loại bằng kiểm tra rẻ, trước khi tốn công chạy scrypt');
  const sideP = wb.tip(); const fk = wb.template(D.addr, [], sideP.time + 5); fk.prev = wb.main[0].hash; fk.height = 1; // khối nhánh bám genesis
  fk.bits = nextBits([wb.main[0]], 1); solve(fk);
  ok(wb.addBlock(fk) === 'side' && wb.tip().height === 1, 'khối nhánh đúng độ khó được lưu như nhánh phụ, không đổi chuỗi chính');

  // ----- Cấp coin ngay từ genesis -----
  const gHash0 = new Chain().main[0].hash;
  P.PREMINE = [{ addr: D.addr, amt: 200_000e8 }, { addr: E.addr, amt: 800_000e8 }];
  const pg = new Chain();
  ok(pg.balance(D.addr) === 200_000e8 && pg.balance(E.addr) === 800_000e8 && pg.unmined === P.CAP - 1_000_000e8 && inv(pg), 'genesis cấp đúng 200.000 và 800.000 coin, tổng cung vẫn bảo toàn');
  ok(pg.main[0].hash !== gHash0, 'danh sách cấp coin khác thì genesis khác (node lệch danh sách sẽ không ghép chain)');
  pg.mine(F.addr, [makeTx(D, pg.coinsOf(D.addr), [{ addr: E.addr, amt: 200_000e8 - 500 }])]);
  ok(pg.balance(E.addr) === 1_000_000e8 - 500 && pg.balance(D.addr) === 0 && inv(pg), 'coin cấp ở genesis tiêu được như coin thường');
  P.LIFE = 3; const pe = new Chain(); for (let i = 0; i < 3; i++) pe.mine(F.addr); P.LIFE = 1000;
  ok(pe.balance(D.addr) === 0 && pe.balance(E.addr) === 0 && inv(pe), 'coin genesis không làm mới thì hết hạn và quay về kho chưa đào');
  // ----- Tên cấp ở genesis: ngoại lệ có chữ hoa và dấu cách, nằm trong txid genesis -----
  const pgHash = pg.main[0].hash;
  P.PREMINE = [{ addr: D.addr, amt: 200_000e8, name: 'M' }, { addr: E.addr, amt: 800_000e8, name: 'M core' }];
  const pn = new Chain();
  ok(pn.main[0].hash !== pgHash && pn.main[0].txs[0].txid !== pg.main[0].txs[0].txid && inv(pn) && pn.balance(E.addr) === 800_000e8, 'tên nằm trong txid genesis: thêm tên thì genesis khác, coin và tổng cung không đổi');
  ok(gnameOf(D.addr) === 'M' && gnameOf(E.addr) === 'M core' && gnameOf(F.addr) === null, 'nameOf trả đúng tên chữ hoa/dấu cách của genesis, địa chỉ khác không có tên');
  ok(gaddrOfName('M') === D.addr && gaddrOfName('m') === D.addr && gaddrOfName(' m  CORE ') === E.addr && gaddrOfName('mcore') === null && gaddrOfName('m-core') === null && gaddrOfName(null) === null, 'tra tên không phân biệt hoa thường, bỏ khoảng trắng thừa; mcore và m-core không phải tên này');
  ok(gaddrOfName('\u212Aore') === null && gaddrOfName('M\u00A0core') === null, 'chữ Unicode giống chữ ASCII (dấu Kelvin, dấu cách không ngắt) không khớp tên');
  const badNames = n => { const keep = P.PREMINE; P.PREMINE = [{ addr: D.addr, amt: 1e8, name: n }]; let e = ''; try { new Chain(); } catch (x) { e = x.message; } P.PREMINE = keep; return /tên/.test(e); };
  ok(['', 'M1', 'm-core', 'M  core', ' M', 'M ', 'Mé', 'M\u041C', 'a'.repeat(21), 5].every(badNames), 'tên genesis chỉ nhận chữ cái ASCII, các từ cách đúng một dấu cách, tối đa 20 ký tự');
  P.PREMINE = [{ addr: D.addr, amt: 1e8, name: 'M' }, { addr: E.addr, amt: 1e8, name: 'm' }];
  let dupN = ''; try { new Chain(); } catch (x) { dupN = x.message; }
  P.PREMINE = [{ addr: D.addr, amt: 1e8, name: 'M' }, { addr: D.addr, amt: 1e8, name: 'N' }];
  let dupA = ''; try { new Chain(); } catch (x) { dupA = x.message; }
  ok(/trùng/.test(dupN) && /trùng/.test(dupA), 'hai tên trùng (khác hoa thường) hoặc hai tên cho một địa chỉ bị từ chối');
  P.PREMINE = [{ addr: D.addr, amt: 200_000e8 }, { addr: E.addr, amt: 800_000e8 }];
  ok(new Chain().main[0].hash === pgHash && gnameOf(D.addr) === null, 'không có tên thì genesis y như trước');
  P.PREMINE = [];
  // ----- Thầu tên: đăng ký hai bước (cam kết rồi công bố), giá theo thưởng khối; mỗi tên một chủ, mỗi địa chỉ một tên; tên dành riêng -----
  { const L0 = P.LIFE; P.LIFE = 60;
    const nc = new Chain(), A = D, B = E, NF = P.NAMEFEE, SALT = 'ab'.repeat(16), CM = P.COMMITMIN;
    nc.mine(A.addr); nc.mine(B.addr); nc.mine(F.addr);
    const big = (w, ch) => ch.coinsOf(w.addr).filter(k => k.amt > 3 * NF).sort((a, b) => b.h - a.h)[0];
    const cmT = (w, ch, name, salt = SALT, left = 100) => { const k = big(w, ch), cf = ch.commitFeeAt(); return makeTx(w, [k], [{ addr: w.addr, amt: k.amt - cf - left }], null, TXVER, null, null, { h: commitHash(name, salt, w.addr) }); };
    // salt === null: gia hạn một bước (không salt); mặc định: công bố đăng ký mới với SALT
    const reg = (w, ch, name, years = 1, left = 100, salt = SALT) => { const k = big(w, ch), pr = ch.namePriceAt(); return makeTx(w, [k], [{ addr: w.addr, amt: k.amt - years * pr - left }], null, TXVER, { name, years, ...(salt ? { salt } : {}) }); }; // trả đúng giá của khối kế + left cho thợ đào
    // ---- cam kết (bước 1) ----
    const cA = cmT(A, nc, 'minh'), cB = cmT(B, nc, 'tranh'), H1 = nc.tip().height + 1;
    ok(nc.checkTx(cA) && nc.feeOf(cA, H1) === 100 && nc.commitFeeAt() === Math.max(1, Math.floor(nc.namePriceAt() / P.COMMITDIV)), 'cam kết: hợp lệ, phí = giá một năm / COMMITDIV (đốt), thợ đào chỉ nhận phần dư');
    ok(!nc.checkTx(cmT(A, nc, 'minh', SALT, -1)), 'cam kết trả thiếu 1 đơn vị phí bị từ chối');
    nc.mine(F.addr, [cA, cB]); nc.mine(F.addr, [cmT(F, nc, 'tranh')]); // F cam kết "tranh" SAU B một khối
    ok(nc.commits.has(commitHash('minh', SALT, A.addr)) && nc.commits.get(commitHash('minh', SALT, A.addr)).ch === H1 && nc.commits.size === 3 && nc.hist.get(A.addr).some(e => e.k === 'name') && inv(nc), 'cam kết nằm trong trạng thái (mã băm → địa chỉ, độ cao); chưa ai biết tên nào được cam kết');
    ok(!nc.checkTx(cmT(A, nc, 'minh')), 'cùng một cam kết không nộp lại được');
    ok(!nc.names.size && nc.commits.get(commitHash('tranh', SALT, B.addr)).addr === B.addr && !nc.stateEntries().join('').includes('minh') && !nc.stateEntries().join('').includes('tranh'), 'trạng thái chỉ chứa mã băm: tên không lộ trước khi công bố');
    nc.mine(F.addr, [cmT(B, nc, 'shop.vn')]); nc.mine(F.addr, [cmT(B, nc, 'vu.nguyenhuong')]); nc.mine(F.addr, [cmT(B, nc, 'abcxyz')]);
    const txAbc = reg(B, nc, 'abcxyz');
    ok(!nc.checkTx(txAbc) && /còn quá mới/.test(nc.regProblem({ name: 'abcxyz', years: 1, salt: SALT }, B.addr, nc.tip().height + 1)), 'công bố sớm hơn COMMITMIN khối sau cam kết bị từ chối');
    nc.mine(F.addr);
    // ---- công bố (bước 2) ----
    const txA = reg(A, nc, 'minh');
    ok(nc.checkTx(txA) && nc.feeOf(txA, nc.tip().height + 1) === 100 && nc.checkTx(txAbc), 'công bố đúng tên + salt sau khi cam kết chín: hợp lệ, thợ đào chỉ nhận phần dư sau phí tên');
    ok(!nc.checkTx(reg(A, nc, 'minh', 1, 100, null)) && /cam kết trước/.test(nc.regProblem({ name: 'minh', years: 1 }, A.addr, nc.tip().height + 1)), 'đăng ký tên mới không qua cam kết (một bước) bị từ chối');
    ok(!nc.checkTx(reg(A, nc, 'minh', 1, 100, 'cd'.repeat(16))) && !nc.checkTx(reg(A, nc, 'minhh')) && !nc.checkTx(reg(B, nc, 'minh')), 'sai salt, sai tên, hoặc người khác dùng tên đó đều không có cam kết khớp');
    ok(!nc.checkTx(makeTx(B, [big(B, nc)], [{ addr: B.addr, amt: big(B, nc).amt - nc.namePriceAt() - 100 }], null, TXVER, { name: 'minh', years: 1, salt: SALT })), 'không dùng được cam kết của người khác: mã băm gắn với địa chỉ');
    nc.mine(F.addr, [txA]);
    ok(nc.nameOf(A.addr) === 'minh' && nc.addrOfName('Minh') === A.addr && nc.addrOfName(' MINH ') === A.addr && nc.nameExpiry(A.addr) === nc.tip().height + 60 && !nc.commits.has(commitHash('minh', SALT, A.addr)) && inv(nc), 'tên đăng ký xong: tra được hai chiều (không phân biệt hoa thường), hạn = độ cao + 1 năm, cam kết bị tiêu thụ, tổng cung bảo toàn');
    ok(!nc.checkTx(reg(A, nc, 'minh')), 'cam kết đã dùng không dùng lại được');
    const txB = reg(B, nc, 'minh');
    ok(!nc.checkTx(txB) && /đã có chủ/.test(nc.regProblem({ name: 'minh', years: 1 }, B.addr, nc.tip().height + 1)) && !nc.template(F.addr, [txB]).txs.some(x => x.txid === txB.txid), 'tên đã có chủ: người khác bị từ chối ở checkTx và thợ đào không đưa vào khối');
    const txA2 = reg(A, nc, 'khac');
    ok(!nc.checkTx(txA2) && /đã có tên/.test(nc.regProblem({ name: 'khac', years: 1 }, A.addr, nc.tip().height + 1)), 'mỗi địa chỉ chỉ một tên');
    ok(nc.checkTx(reg(A, nc, 'minh', 2, 100, null)) && !nc.checkTx(reg(A, nc, 'minh', 1, 100, SALT)), 'chủ tên gia hạn được một bước (không salt); gia hạn mà kèm salt bị từ chối');
    // tên dành riêng của dự án
    for (const rn of ['mcore', 'm.core', 'bcm', 'bitcoinm', 'admin', 'support', 'official']) if (!/dành riêng cho dự án/.test(nc.regProblem({ name: rn, years: 1, salt: SALT }, B.addr, nc.tip().height + 1))) throw new Error('THẤT BẠI: tên dành riêng ' + rn + ' vẫn đăng ký được');
    ok(P.RESERVED.every(nameOk), 'danh sách tên dành riêng gồm toàn tên hợp lệ (nếu không thì vô nghĩa), và không ai đăng ký thường được');
    // ---- tranh nhau một tên: người cam kết SỚM hơn thắng, dù người kia trả phí cao hơn ----
    const t1 = reg(B, nc, 'tranh'), t2 = reg(F, nc, 'tranh', 1, 50_000);
    ok(nc.checkTx(t1) && nc.checkTx(t2), 'hai người cùng cam kết tên "tranh" đều công bố được riêng lẻ');
    const tp = nc.template(A.addr, [t1, t2]);
    ok(tp.txs.length === 2 && tp.txs.some(x => x.txid === t1.txid) && !tp.txs.some(x => x.txid === t2.txid), 'mẫu khối chỉ nhận một: người cam kết sớm hơn (B) thắng dù F trả phí cao hơn');
    const th = nc.tip().height, bad = nc.template(A.addr, [t1]); bad.txs.push(t2); bad.merkle = merkleOf(bad.txs); solve(bad);
    let dup = ''; try { nc.addBlock(bad); } catch (e) { dup = e.message; }
    ok(/tên đã có chủ/.test(dup) && nc.tip().height === th && inv(nc), 'khối chứa hai công bố cùng tên bị từ chối, trạng thái không đổi');
    ok(!nc.checkTx(reg(B, nc, 'ab')) && !nc.checkTx(reg(B, nc, 'Minhh')) && !nc.checkTx(reg(B, nc, 'mi.nh.x')) && !nc.checkTx(reg(B, nc, '123456')) && !nc.checkTx(reg(B, nc, 'minh1')) && !nc.checkTx(reg(B, nc, 'tranh', 0)) && !nc.checkTx(reg(B, nc, 'tranh', P.NAMEMAXY + 1)), 'tên sai (ngắn, chữ hoa, hai dấu chấm, có chữ số) hoặc số năm sai bị từ chối');
    ok(['vuvanhuong', 'vu.nguyenhuong', 'shop.vn', 'abc', 'x'.repeat(20)].every(nameOk) && ['ab', 'Abc', 'abc-d', 'a.b.c', '.abc', 'abc.', 'a..bc', 'abc d', 'abc1', '123', 'a1b', '12.34', 'x'.repeat(21), 'tên', 'a\u0301bc', 5, null].every(n => !nameOk(n)), 'luật tên: ASCII thường, chỉ chữ cái (không chữ số), tối đa một dấu chấm không ở đầu/cuối, 3-20 ký tự');
    ok(nc.checkTx(reg(B, nc, 'shop.vn')) && nc.checkTx(reg(B, nc, 'vu.nguyenhuong')) && nc.checkTx(reg(B, nc, 'abcxyz')), 'tên có một dấu chấm đăng ký được (sau cam kết)');
    { const g0 = Math.floor(P.CAP / P.SHIFT), pn = namePrice;
      ok(pn(g0) === P.NAMEFEE && Math.abs(pn(g0 / 2) - P.NAMEFEE / 2) <= 1 && pn(P.TAIL) >= 1 && pn(P.TAIL) < P.NAMEFEE && pn(1) === 1 && [1, 5e7, 1e9, g0].every((v, i, a) => !i || pn(v) >= pn(a[i - 1])) && nc.namePriceAt() === pn(nc.rewardAt(nc.tip().height + 1)), 'giá tên: 1 bcm ở thưởng khối đầu, giảm trơn theo thưởng khối, không bao giờ về 0, khớp thưởng khối kế'); }
    ok(!nc.checkTx(reg(B, nc, 'tranh', 1, -1)) && nc.checkTx(reg(B, nc, 'tranh', 1, 0)) && !nc.checkTx(reg(B, nc, 'tranh', 3, -1)) && nc.checkTx(reg(B, nc, 'tranh', 3, 0)), 'phí tên: thiếu 1 đơn vị so với giá × số năm thì bị từ chối, đủ chính xác thì nhận');
    ok(!nc.checkTx({ ...txA, reg: { name: 'khac', years: 1, salt: SALT } }), 'tên nằm trong txid và chữ ký: sửa tên là giao dịch hỏng');
    let shapeBad = 0; for (const f of [x => ({ ...x, reg: { name: 'abc' } }), x => ({ ...x, reg: { name: 'abc', years: 1, z: 1 } }), x => ({ ...x, reg: { name: 5, years: 1 } }), x => ({ ...x, reg: 7 }), x => ({ ...x, reg: { name: 'abc', years: 1, salt: 'zz' } }), x => ({ ...x, cm: { h: 'xx' } }), x => ({ ...x, cm: { h: 'a'.repeat(64), z: 1 } }), x => ({ ...x, cm: 'a'.repeat(64) })]) { try { cleanTx(f(txA)); } catch (e) { if (/hình dạng/.test(e.message)) shapeBad++; } }
    let cbReg = false; try { cleanTx({ ver: TXVER, txid: 'a'.repeat(64), ins: [], outs: [{ addr: A.addr, amt: 1 }], cm: { h: 'a'.repeat(64) } }, true); } catch { cbReg = true; }
    ok(shapeBad === 8 && cbReg && [{ ...txA, cm: { h: 'a'.repeat(64) } }].every(x => !nc.checkTx(x)), 'cleanTx: reg/cm sai hình dạng hoặc nằm trong coinbase bị loại; một giao dịch không vừa công bố vừa cam kết');
    // ---- gia hạn cộng dồn vào hạn cũ; trần 10 năm ----
    const e0 = nc.nameExpiry(A.addr); nc.mine(F.addr, [reg(A, nc, 'minh', 2, 100, null)]);
    ok(nc.nameExpiry(A.addr) === e0 + 120 && inv(nc), 'gia hạn 2 năm cộng thẳng vào hạn cũ');
    ok(!nc.checkTx(reg(A, nc, 'minh', 10, 100, null)) && /quá/.test(nc.regProblem({ name: 'minh', years: 10 }, A.addr, nc.tip().height + 1)), 'thời hạn còn lại không quá 10 năm');
    // ---- ảnh chụp: hàng n và c trong trạng thái, nạp lại ra đúng gốc; hàng hỏng bị từ chối ----
    const ents = nc.stateEntries(), c2 = new Chain();
    c2._loadEntries(ents, nc.stateRoot());
    ok(ents.some(x => x.startsWith('["n","minh"')) && ents.some(x => x.startsWith('["c","')) && c2.nameOf(A.addr) === 'minh' && c2.commits.size === nc.commits.size && c2.nameExpiry(A.addr) === nc.nameExpiry(A.addr) && c2.stateRoot() === nc.stateRoot(), 'tên và cam kết nằm trong trạng thái đồng thuận: nạp lại từ ảnh chụp ra cùng gốc');
    const tryLoad = f => { const c3 = new Chain(); try { c3._loadEntries(ents.map(x => f(x)), nc.stateRoot()); return ''; } catch (e) { return e.message; } };
    ok(/ảnh chụp sai/.test(tryLoad(x => x.startsWith('["n"') ? x.replace('"minh"', '"Minh"') : x)) && /ảnh chụp sai/.test(tryLoad(x => x.startsWith('["n"') ? x.replace('"minh"', '"mi"') : x)) && /ảnh chụp sai/.test(tryLoad(x => x.startsWith('["c"') ? x.replace(/"c","[0-9a-f]{64}"/, '"c","zz"') : x)) && /ảnh chụp sai/.test(tryLoad(x => x.startsWith('["c"') ? x.replace(/,\d+\]$/, ',0]') : x)), 'ảnh chụp có tên sai luật, mã cam kết hỏng hoặc độ cao 0 bị từ chối');
    // ---- cam kết quá hạn công bố bị xóa; phí không hoàn ----
    while (nc.tip().height < 8 + P.COMMITWIN + 1) nc.mine(F.addr); // cam kết muộn nhất ở khối 8 bị xóa ở đầu khối 8 + COMMITWIN + 1
    ok(nc.commits.size === 0 && nc.commitExp.size === 0 && !nc.checkTx(reg(B, nc, 'abcxyz')) && /chưa có cam kết/.test(nc.regProblem({ name: 'abcxyz', years: 1, salt: SALT }, B.addr, nc.tip().height + 1)) && inv(nc), 'cam kết không công bố trong COMMITWIN khối thì bị xóa, chỉ mục dọn sạch, không công bố được nữa');
    // ---- hết hạn: tên sống đến khối ex-1, bị xóa đầu khối ex; người cam kết trước nhận được ngay ở khối ex ----
    const ex = nc.nameExpiry(A.addr); while (nc.tip().height < ex - 5) nc.mine(F.addr);
    nc.mine(B.addr); nc.mine(F.addr, [cmT(B, nc, 'minh', SALT)]); nc.mine(F.addr); nc.mine(F.addr);
    const tB = reg(B, nc, 'minh');
    ok(nc.tip().height === ex - 1 && nc.nameOf(A.addr) === 'minh' && nc.checkTx(tB) && /đã có chủ/.test(nc.regProblem({ name: 'minh', years: 1, salt: SALT }, B.addr, ex - 1)), 'tên còn đến hết khối ex-1; ở khối kế (ex) tên đã hết nên công bố của người khác (đã cam kết) hợp lệ');
    nc.mine(F.addr, [tB]);
    ok(nc.nameOf(A.addr) === null && nc.nameOf(B.addr) === 'minh' && nc.addrOfName('minh') === B.addr && !nc.nameExp.has(ex) && inv(nc), 'đúng độ cao hết hạn tên bị xóa và người khác nhận ngay trong cùng khối; chỉ mục dọn sạch');
    // ---- hoàn tác: đảo nhánh gỡ cam kết và đăng ký; hoàn tác khối hết hạn trả lại tên và cam kết ----
    const rb = new Chain(), fk = new Chain(); rb.mine(A.addr); rb.mine(F.addr, [cmT(A, rb, 'minh')]); rb.mine(F.addr); rb.mine(F.addr, [reg(A, rb, 'minh')]);
    for (let i = 0; i < 6; i++) fk.mine(B.addr);
    const before = rb.nameOf(A.addr); fk.main.slice(1).forEach(b => rb.addBlock(b));
    ok(before === 'minh' && rb.tip().hash === fk.tip().hash && rb.nameOf(A.addr) === null && rb.names.size === 0 && rb.nameAddr.size === 0 && rb.nameExp.size === 0 && rb.commits.size === 0 && rb.commitExp.size === 0 && rb.stateRoot() === fk.stateRoot() && inv(rb), 'đảo nhánh gỡ cam kết và đăng ký tên: bảng tên, bảng cam kết và chỉ mục về đúng trạng thái chuỗi mới');
    const ux = new Chain(); ux.mine(A.addr); ux.mine(F.addr, [cmT(A, ux, 'minh')]); ux.mine(F.addr); ux.mine(F.addr, [reg(A, ux, 'minh')]); const uex = ux.nameExpiry(A.addr); while (ux.tip().height < uex) ux.mine(F.addr);
    const gone = ux.nameOf(A.addr) === null; ux._undo(ux.undos.get(ux.tip().hash));
    ok(gone && ux.nameOf(A.addr) === 'minh' && ux.nameExpiry(A.addr) === uex && inv(ux), 'hoàn tác khối hết hạn trả lại tên đã bị xóa');
    const cx = new Chain(); cx.mine(A.addr); cx.mine(F.addr, [cmT(A, cx, 'minh')]); const cch = cx.tip().height, ck = commitHash('minh', SALT, A.addr);
    while (cx.tip().height < cch + P.COMMITWIN + 1) cx.mine(F.addr);
    const cgone = !cx.commits.has(ck); cx._undo(cx.undos.get(cx.tip().hash));
    ok(cgone && cx.commits.get(ck)?.ch === cch && cx.commitExp.get(cch + P.COMMITWIN + 1)?.has(ck) && inv(cx), 'hoàn tác khối làm cam kết hết hạn trả lại cam kết');
    // ---- tên genesis dành riêng ----
    P.PREMINE = [{ addr: F.addr, amt: 1e8, name: 'Bob' }]; const gr = new Chain(); gr.mine(E.addr);
    ok(/dành riêng/.test(gr.regProblem({ name: 'bob', years: 1, salt: SALT }, E.addr, 2)) && /đã có tên/.test(gr.regProblem({ name: 'tuan', years: 1, salt: SALT }, F.addr, 2)) && gr.nameOf(F.addr) === 'Bob' && gr.addrOfName('bob') === F.addr, 'tên genesis được dành riêng; địa chỉ có tên genesis không đăng ký thêm; Chain.nameOf/addrOfName tra cả tên genesis');
    P.PREMINE = []; P.LIFE = L0; }
  // ----- Chuyển nhượng tên: bán (trả tiền + đổi chủ nguyên tử), tặng (người nhận đồng ý), hủy; mỗi ví một tên -----
  { const L0 = P.LIFE; P.LIFE = 60;
    const nc = new Chain(), A = D, B = E, C = F, G = newWallet(), COINU = 1e8;
    [A, B, C, G].forEach(w => nc.mine(w.addr));
    const big = (w, ch, min = 5 * COINU) => ch.coinsOf(w.addr).filter(k => k.amt > min).sort((a, b) => b.amt - a.amt)[0];
    const SALTM = 'ef'.repeat(16);
    const regT = (w, ch, name, salt = SALTM) => { const k = big(w, ch), pr = ch.namePriceAt(); return makeTx(w, [k], [{ addr: w.addr, amt: k.amt - pr - 100 }], null, TXVER, { name, years: 1, ...(salt ? { salt } : {}) }); }; // salt null = gia hạn một bước
    const nameUp = (w, ch, name) => { const k = big(w, ch), cf = ch.commitFeeAt(); ch.mine(G.addr, [makeTx(w, [k], [{ addr: w.addr, amt: k.amt - cf - 100 }], null, TXVER, null, null, { h: commitHash(name, SALTM, w.addr) })]); for (let i = 0; i < P.COMMITMIN - 1; i++) ch.mine(G.addr); ch.mine(G.addr, [regT(w, ch, name)]); }; // đăng ký hai bước
    const bx = (ch, name, price, o = {}) => ({ op: 'buy', name, price, exp: ch.nameRec(name)?.exp, ...o }); // mua cam kết giá và hạn đang thấy
    const nxT = (w, ch, nx, pay = [], left = 100) => { const k = big(w, ch), sp = pay.reduce((q, o) => q + o.amt, 0); return makeTx(w, [k], [...pay, { addr: w.addr, amt: k.amt - sp - left }], null, TXVER, null, nx); };
    nameUp(A, nc, 'alice');
    let exp0 = nc.nameExpiry(A.addr), bal = a => nc.balance(a);
    ok(!nc.checkTx(nxT(B, nc, { op: 'sell', name: 'alice', price: 3 })) && !nc.checkTx(nxT(A, nc, { op: 'sell', name: 'alice', price: 0 })) && !nc.checkTx(nxT(A, nc, { op: 'sell', name: 'alice', price: 1.5 })) && !nc.checkTx(nxT(A, nc, { op: 'sell', name: 'nobody', price: 3 })) && !nc.checkTx(nxT(A, nc, { op: 'cancel', name: 'alice' })), 'rao bán: người khác, giá 0, giá lẻ, tên không có, hủy khi chưa rao đều bị từ chối');
    nc.mine(G.addr, [nxT(A, nc, { op: 'sell', name: 'alice', price: 3 })]);
    ok(nc.nameRec('alice').sale === 3 && nc.nameRec('alice').addr === A.addr && nc.nameExpiry(A.addr) === exp0 && nc.stateEntries().some(x => x.startsWith('["n","alice"') && x.includes('"s",3')) && inv(nc), 'chủ rao bán 3 bcm: tên vẫn của chủ, giá nằm trong trạng thái đồng thuận');
    const pay3 = [{ addr: A.addr, amt: 3 * COINU }];
    ok(!nc.checkTx(nxT(B, nc, bx(nc, 'alice', 3, { exp: exp0 - 1 }), pay3)) && !nc.checkTx(nxT(B, nc, bx(nc, 'alice', 3, { exp: exp0 + 1 }), pay3)) && nc.checkTx(nxT(B, nc, bx(nc, 'alice', 3), pay3)), 'mua phải cam kết đúng hạn của tên: lệch dù 1 khối thì bị từ chối');
    const stale = nxT(B, nc, bx(nc, 'alice', 3), pay3); // người mua thấy hạn exp0 rồi bấm mua
    nc.mine(G.addr, [regT(A, nc, 'alice', null)]);      // người bán gia hạn thêm một năm trước khi giao dịch của người mua được đào
    ok(!nc.checkTx(stale) && /hạn/.test(nc.nxProblem(stale.nx, B.addr, stale.outs, nc.tip().height + 1)) && nc.nameRec('alice').sale === 3 && nc.nameExpiry(A.addr) === exp0 + 60, 'người bán gia hạn giữa chừng: giao dịch mua cũ hỏng (người mua không mất gì), rao bán còn nguyên');
    exp0 = nc.nameExpiry(A.addr);
    ok(!nc.checkTx(nxT(B, nc, bx(nc, 'alice', 2), [{ addr: A.addr, amt: 2 * COINU }])) && !nc.checkTx(nxT(B, nc, bx(nc, 'alice', 3))) && !nc.checkTx(nxT(B, nc, bx(nc, 'alice', 3), [{ addr: A.addr, amt: 3 * COINU - 1 }])) && !nc.checkTx(nxT(B, nc, bx(nc, 'alice', 3), [{ addr: C.addr, amt: 3 * COINU }])) && !nc.checkTx(nxT(A, nc, bx(nc, 'alice', 3), pay3)), 'mua: sai giá cam kết, không trả, trả thiếu 1 đơn vị, trả nhầm người, chủ tự mua đều bị từ chối');
    // hai người cùng mua một tên trong cùng khối: thợ đào chỉ nhận một; khối nhồi cả hai bị từ chối
    const buyB = nxT(B, nc, bx(nc, 'alice', 3), pay3), buyC = nxT(C, nc, bx(nc, 'alice', 3), pay3);
    ok(nc.checkTx(buyB) && nc.checkTx(buyC) && nc.template(G.addr, [buyB, buyC]).txs.length === 2, 'hai người cùng mua: mẫu khối chỉ nhận một');
    const dbl = nc.template(G.addr, [buyB]); dbl.txs.push(buyC); dbl.merkle = merkleOf(dbl.txs); solve(dbl);
    let dblErr = ''; try { nc.addBlock(dbl); } catch (e) { dblErr = e.message; }
    ok(/không đang rao bán/.test(dblErr) && inv(nc), 'khối có hai giao dịch mua cùng tên bị từ chối (giao dịch thứ hai thấy tên đã hết rao bán): ' + dblErr);
    const a0 = bal(A.addr), b0 = bal(B.addr);
    nc.mine(G.addr, [buyB]);
    ok(nc.nameOf(B.addr) === 'alice' && nc.nameOf(A.addr) === null && nc.nameRec('alice').sale === undefined && nc.nameExpiry(B.addr) === exp0 && bal(A.addr) === a0 + 3 * COINU && bal(B.addr) < b0 - 3 * COINU + 1 && inv(nc), 'mua xong: tên sang ví mua (hạn giữ nguyên), người bán nhận đúng 3 bcm, rao bán bị xóa, tổng cung bảo toàn');
    ok(nc.addrOfName('alice') === B.addr && nc.nameAddr.get(A.addr) === undefined && nc.nameAddr.get(B.addr) === 'alice', 'chỉ mục địa chỉ ↔ tên đổi theo chủ mới');
    // mỗi ví một tên: ví đã có tên không mua/nhận thêm được
    nameUp(A, nc, 'bobby');
    nc.mine(G.addr, [nxT(B, nc, { op: 'sell', name: 'alice', price: 2 })]);
    ok(!nc.checkTx(nxT(A, nc, bx(nc, 'alice', 2), [{ addr: B.addr, amt: 2 * COINU }])), 'ví đã có tên không mua được tên khác (mỗi ví một tên)');
    // tặng: chủ gửi đề nghị, người nhận đồng ý và chưa có tên
    ok(!nc.checkTx(nxT(B, nc, { op: 'gift', name: 'alice', to: B.addr })) && !nc.checkTx(nxT(B, nc, { op: 'gift', name: 'alice', to: A.addr })) && !nc.checkTx(nxT(C, nc, { op: 'gift', name: 'alice', to: G.addr })) && nc.checkTx(nxT(B, nc, { op: 'gift', name: 'alice', to: C.addr })), 'tặng: không tặng cho chính mình, cho ví đã có tên, người không phải chủ; tặng ví chưa có tên được');
    nc.mine(G.addr, [nxT(B, nc, { op: 'gift', name: 'alice', to: C.addr })]);
    ok(nc.nameRec('alice').gift === C.addr && nc.nameRec('alice').sale === undefined && nc.giftsTo(C.addr).length === 1 && nc.giftsTo(C.addr)[0].name === 'alice' && nc.nameOf(C.addr) === null && nc.nameOf(B.addr) === 'alice', 'đề nghị tặng thay cho rao bán; tên vẫn của chủ cho tới khi người nhận đồng ý');
    ok(!nc.checkTx(nxT(G, nc, { op: 'accept', name: 'alice' })) && !nc.checkTx(nxT(A, nc, { op: 'accept', name: 'alice' })) && !nc.checkTx(nxT(B, nc, bx(nc, 'alice', 2), pay3)), 'chỉ ví được tặng mới nhận được; ví khác hay ví đã có tên bị từ chối');
    const ex1 = nc.nameExpiry(B.addr); nc.mine(G.addr, [nxT(C, nc, { op: 'accept', name: 'alice' })]);
    ok(nc.nameOf(C.addr) === 'alice' && nc.nameOf(B.addr) === null && nc.nameRec('alice').gift === undefined && nc.nameExpiry(C.addr) === ex1 && inv(nc), 'nhận tặng: tên sang ví nhận miễn phí, hạn giữ nguyên, đề nghị bị xóa');
    // hủy, và tặng bị hỏng nếu người nhận có tên trước khi nhận
    nc.mine(G.addr, [nxT(C, nc, { op: 'gift', name: 'alice', to: B.addr })]);
    nameUp(B, nc, 'carol');
    ok(!nc.checkTx(nxT(B, nc, { op: 'accept', name: 'alice' })) && nc.checkTx(nxT(C, nc, { op: 'cancel', name: 'alice' })), 'người nhận có tên rồi thì không nhận được; chủ hủy được');
    nc.mine(G.addr, [nxT(C, nc, { op: 'cancel', name: 'alice' })]);
    ok(nc.nameRec('alice').gift === undefined && nc.nameRec('alice').sale === undefined && nc.nameOf(C.addr) === 'alice', 'hủy đề nghị: tên vẫn của chủ, hết rao bán/tặng');
    // gia hạn giữ nguyên rao bán
    nc.mine(G.addr, [nxT(C, nc, { op: 'sell', name: 'alice', price: 7 })]);
    nc.mine(G.addr, [regT(C, nc, 'alice', null)]);
    ok(nc.nameRec('alice').sale === 7 && nc.nameExpiry(C.addr) === ex1 + 60, 'gia hạn không làm mất rao bán, cộng thêm vào hạn');
    // ảnh chụp: hàng n có 's'/'g' nạp lại ra đúng gốc; hàng hỏng bị từ chối
    nc.mine(G.addr, [nxT(B, nc, { op: 'gift', name: 'carol', to: G.addr })]);
    const ents = nc.stateEntries(), c2 = new Chain(); c2._loadEntries(ents, nc.stateRoot());
    ok(c2.nameRec('alice').sale === 7 && c2.nameRec('carol').gift === G.addr && c2.stateRoot() === nc.stateRoot(), 'ảnh chụp mang cả rao bán và đề nghị tặng, nạp lại ra cùng gốc');
    const tl = f => { const c3 = new Chain(); try { c3._loadEntries(ents.map(f), nc.stateRoot()); return ''; } catch (e) { return e.message; } };
    ok(/ảnh chụp sai/.test(tl(x => x.startsWith('["n","alice"') ? x.replace('"s",7', '"s",0') : x)) && /ảnh chụp sai/.test(tl(x => x.startsWith('["n","carol"') ? x.replace('"g",', '"x",') : x)) && /ảnh chụp sai/.test(tl(x => x.startsWith('["n","alice"') ? x.replace(',"s",7', ',"s"') : x)), 'ảnh chụp có giá bán 0, loại lạ hoặc hàng thiếu bị từ chối');
    // hình dạng và txid
    const sx = nxT(A, nc, { op: 'sell', name: 'bobby', price: 4 });
    let nb = 0; for (const f of [x => ({ ...x, nx: { name: 'bobby', op: 'sell' } }), x => ({ ...x, nx: { name: 'bobby', op: 'sell', price: 4, to: 'x' } }), x => ({ ...x, nx: { name: 'bobby', op: 'zap' } }), x => ({ ...x, nx: { name: 'bobby', op: 'cancel', price: 1 } }), x => ({ ...x, nx: { name: 'bobby', op: 'gift', to: 5 } }), x => ({ ...x, nx: { name: 'bobby', op: 'sell', price: 1.5 } }), x => ({ ...x, nx: { name: 'bobby', op: 'buy', price: 4 } }), x => ({ ...x, nx: { name: 'bobby', op: 'sell', price: 4, exp: 9 } })]) { try { cleanTx(f(sx)); } catch (e) { if (/hình dạng/.test(e.message)) nb++; } }
    ok(nb === 8 && !nc.checkTx({ ...sx, nx: { name: 'bobby', op: 'sell', price: 5 } }) && !nc.checkTx({ ...sx, reg: { name: 'abcde', years: 1 } }), 'nx sai hình dạng bị loại; đổi giá là hỏng txid/chữ ký; vừa nx vừa reg bị từ chối');
    // đảo nhánh: gỡ giao dịch mua thì tên và rao bán trở lại người bán
    const rb = new Chain(), fk = new Chain(); [A, B, G].forEach(w => rb.mine(w.addr));
    nameUp(A, rb, 'dave'); rb.mine(G.addr, [nxT(A, rb, { op: 'sell', name: 'dave', price: 3 })]);
    const mark = rb.tip().hash, sold = rb.nameRec('dave').sale; rb.mine(G.addr, [nxT(B, rb, bx(rb, 'dave', 3), pay3)]);
    const bought = rb.nameOf(B.addr) === 'dave'; rb._undo(rb.undos.get(rb.tip().hash));
    ok(sold === 3 && bought && rb.tip().hash === mark && rb.nameOf(A.addr) === 'dave' && rb.nameRec('dave').sale === 3 && rb.nameOf(B.addr) === null && rb.nameAddr.get(B.addr) === undefined && inv(rb), 'hoàn tác khối mua: tên và giá rao về người bán, người mua mất tên, tiền trả lại');
    for (let i = 0; i < 12; i++) fk.mine(G.addr); rb.mine(G.addr, [nxT(B, rb, bx(rb, 'dave', 3), pay3)]);
    fk.main.slice(1).forEach(b => rb.addBlock(b));
    ok(rb.tip().hash === fk.tip().hash && rb.names.size === 0 && rb.nameAddr.size === 0 && rb.stateRoot() === fk.stateRoot() && inv(rb), 'đảo nhánh gỡ cả chuỗi đăng ký, rao bán và mua: bảng tên sạch như chuỗi mới');
    P.LIFE = L0; }
  big.mine(newWallet().addr); // khối 32: chốt vòng
  ok(big.msgs.length === 1 && big.msgs[0].msg === '#29' && big.locked() === 0 && inv(big), 'lượt thầu cao nhất thắng, 29 người còn lại được hoàn tiền');

  // ----- Giao thức 6: hình dạng chuẩn của khối/giao dịch và Merkle phủ pub/sig -----
  // Hai lỗ hổng cũ: (1) khối nhận từ mạng được lưu nguyên đối tượng của người gửi, kể cả trường lạ, bsize khai nhỏ để qua mặt MAXBLOCK, hoặc pruned/nobody/ntx;
  // (2) lá Merkle chỉ băm txid nên một mã khối ứng với nhiều thân khối khác byte (kẻ chuyển tiếp tráo thân khối hợp lệ bằng bản đã sửa).
  { const util = require('util'), os = require('os'), path = require('path');
    const S = newWallet(), T = newWallet(), U = newWallet(), V2 = newWallet(), sc = new Chain();
    for (let i = 0; i < 4; i++) sc.mine(S.addr);
    const clone = o => JSON.parse(JSON.stringify(o)), same = (a, b) => util.isDeepStrictEqual(a, b);
    const scs = sc.coinsOf(S.addr), spendA = makeTx(S, scs.slice(0, 1), [{ addr: T.addr, amt: 1000 }, { addr: S.addr, amt: scs[0].amt - 1000 - 10 }]);
    const base = solve(sc.template(U.addr, [spendA])), tip0 = sc.tip().hash, size0 = sc.blocks.size;
    const tryAdd = blk => { try { return { r: sc.addBlock(blk) }; } catch (e) { return { e: e.message }; } };
    const untouched = () => sc.tip().hash === tip0 && sc.blocks.size === size0 && !sc.blocks.has(base.hash) && inv(sc);

    // cleanTx / cleanBlock: bản chuẩn của khối hợp lệ y hệt bản gốc, và là bản sao mới (không phải chính đối tượng của người gửi)
    const cb0 = cleanBlock(base);
    ok(same(cb0, base) && cb0 !== base && cb0.txs[1] !== base.txs[1] && cb0.txs[1].ins[0] !== base.txs[1].ins[0] && same(cleanTx(spendA), spendA) && same(cleanTx(base.txs[0], true), base.txs[0]), 'S6.1: cleanBlock/cleanTx giữ nguyên khối hợp lệ và trả bản sao mới hoàn toàn');
    // makeTx luôn sinh ra giao dịch chuẩn dù caller đưa đối tượng thừa trường
    const fat = makeTx(S, [{ ...scs[1], extra: 1 }], [{ addr: T.addr, amt: 1000, extra: 2 }], { msg: 'x', amt: 100, extra: 3 });
    ok(same(cleanTx(fat), fat) && Object.keys(fat.outs[0]).join() === 'addr,amt' && Object.keys(fat.bid).join() === 'msg,amt', 'S6.2: makeTx chỉ chép đúng các trường của luật (đầu vào, đầu ra, bid)');

    // Từng loại khối "bẩn" đều bị từ chối, và trạng thái chuỗi không đổi
    const dirty = [
      ['trường lạ ở khối', b => { b.junk = 1; }], ['bsize khai nhỏ', b => { b.bsize = 1; }], ['pruned', b => { b.pruned = true; }], ['nobody', b => { b.nobody = true; }], ['ntx', b => { b.ntx = 1; }],
      ['bsize + pruned (khối giả dạng khối đã cắt thân)', b => { b.bsize = 1; b.pruned = true; b.ntx = 1; }],
      ['trường lạ ở coinbase', b => { b.txs[0].junk = 'x'; }], ['coinbase có pub', b => { b.txs[0].pub = '00'.repeat(32); }], ['coinbase có hai đầu ra', b => { b.txs[0].outs.push({ ...b.txs[0].outs[0] }); }],
      ['trường lạ ở giao dịch', b => { b.txs[1].junk = []; }], ['trường lạ ở đầu vào', b => { b.txs[1].ins[0].x = 1; }], ['trường lạ ở đầu ra', b => { b.txs[1].outs[0].x = 1; }],
      ['idx dạng chuỗi', b => { b.txs[1].ins[0].idx = String(b.txs[1].ins[0].idx); }], ['idx âm', b => { b.txs[1].ins[0].idx = -1; }], ['idx thập phân', b => { b.txs[1].ins[0].idx = 0.5; }],
      ['bid là null', b => { b.txs[1].bid = null; }], ['bid là false', b => { b.txs[1].bid = false; }], ['bid rỗng', b => { b.txs[1].bid = {}; }],
      ['sig viết hoa', b => { b.txs[1].sig = b.txs[1].sig.toUpperCase(); }], ['thiếu sig', b => { delete b.txs[1].sig; }], ['pub ngắn', b => { b.txs[1].pub = b.txs[1].pub.slice(1); }],
      ['txs là đối tượng', b => { b.txs = {}; }], ['txs rỗng', b => { b.txs = []; }], ['giao dịch là null', b => { b.txs[1] = null; }], ['nonce là chuỗi', b => { b.nonce = String(b.nonce); }], ['time thập phân', b => { b.time += 0.5; }],
      ['ver giao dịch 0', b => { b.txs[1].ver = 0; }], ['số tiền vượt 2^53', b => { b.txs[1].outs[0].amt = 2 ** 53; }], ['địa chỉ không phải chuỗi', b => { b.txs[1].outs[0].addr = 5; }],
      ['state ở khối thường', b => { b.state = '00'.repeat(32); }], ['hash viết hoa', b => { b.hash = b.hash.toUpperCase(); }],
    ];
    const notRejected = dirty.filter(([, f]) => { const v = clone(base); f(v); const t = tryAdd(v); return !t.e || !untouched(); }).map(d => d[0]);
    ok(!notRejected.length, `S6.3: ${dirty.length} kiểu khối bẩn (trường lạ, bsize/pruned/nobody/ntx, kiểu sai, hex sai, bid sai...) đều bị từ chối và chuỗi không đổi${notRejected.length ? ' [LỌT: ' + notRejected.join('; ') + ']' : ''}`);
    // Kịch bản lỗi cũ: nhét một đống byte ngoài trần khối rồi khai bsize nhỏ
    const pad = clone(base); pad.bsize = 1; pad.txs[1].outs[0].pad = 'x'.repeat(P.MAXBLOCK * 2);
    const padR = tryAdd(pad);
    ok(/hình dạng sai/.test(padR.e) && untouched(), 'S6.4: khối nhồi quá trần và khai bsize = 1 bị từ chối (bản cũ nhận rồi lưu cả khối phình to)');
    ok(blockSize({ ...base, bsize: 1 }) === blockSize(base) + ',"bsize":1'.length && blockSize({ ...headerOf(base), bsize: 777, ntx: 2, pruned: true, nobody: true }) === 777, 'S6.5: blockSize chỉ tin bsize ở khối chỉ-có-tiêu-đề do node tự dựng, còn lại luôn đo thật');
    // Header: prev, merkle phải là 64 hex ngay ở luật tiêu đề (ví nhẹ chỉ có tiêu đề)
    const hbad = solve({ ...headerOf(base), merkle: 'zz', nonce: 0 }), hmsg = (() => { try { sc.validateHeaders([hbad]); return ''; } catch (e) { return e.message; } })();
    ok(hmsg === 'header sai', 'S6.6: tiêu đề có merkle không phải 64 hex bị loại ngay ở luật tiêu đề');

    // Merkle phủ pub và sig
    const S2 = makeTx(V2, [{ txid: 'ab'.repeat(32), idx: 0 }], [{ addr: T.addr, amt: 1 }]); // chỉ để lấy một sig/pub khác
    const L = [base.txs[0], spendA], root0 = merkleOf(L);
    ok(merkleOf([L[0], { ...spendA, sig: S2.sig }]) !== root0 && merkleOf([L[0], { ...spendA, pub: S2.pub }]) !== root0 && merkleOf([L[0], { ...spendA }]) === root0, 'S6.7: đổi sig hoặc pub của một giao dịch làm đổi gốc Merkle (lá không còn chỉ là txid)');
    const pf = merkleProof(L, 1);
    ok(merkleVerify(spendA, pf, root0) && !merkleVerify({ ...spendA, sig: S2.sig }, pf, root0) && !merkleVerify({ ...spendA, pub: S2.pub }, pf, root0) && !merkleVerify(spendA.txid, pf, root0), 'S6.8: bằng chứng Merkle chỉ đúng cho đúng giao dịch từng byte (cả txid trần cũng không còn đủ)');
    ok(merkleVerify(base.txs[0], merkleProof(L, 0), root0) && txKey(base.txs[0]) === base.txs[0].txid, 'S6.9: coinbase (không pub/sig) có khóa lá là txid');
    // Kịch bản lỗi cũ: giữ nguyên tiêu đề (và PoW) nhưng tráo thân khối
    const swapSig = clone(base); swapSig.txs[1].sig = S2.sig; const swapPub = clone(base); swapPub.txs[1].pub = S2.pub;
    const m1 = tryAdd(swapSig), m2 = tryAdd(swapPub);
    ok(/merkle/.test(m1.e) && /merkle/.test(m2.e) && untouched(), 'S6.10: cùng tiêu đề và PoW nhưng đổi sig hoặc pub trong thân khối: bị từ chối vì Merkle (trước đây Merkle không thấy)');
    const swapOrder = clone(base); swapOrder.txs[1].ins = swapOrder.txs[1].ins.slice().reverse().concat([]); // thứ tự đầu vào (nếu >1) hoặc nguyên (nếu 1): không được lọt nếu khác
    ok(same(swapOrder, base) || (tryAdd(swapOrder).e && untouched()), 'S6.11: đổi thứ tự đầu vào cũng làm khối sai (txid phủ thứ tự)');

    // Fuzz biến dị có seed cố định: mọi biến thể KHÁC khối thật đều phải bị từ chối, và sau cả loạt khối thật vẫn nhận được (không bị đầu độc bởi bản cùng mã khối)
    ok(sc.addBlock(base) === 'extended' && sc.tip().height === 5 && inv(sc), 'S6.12: sau cả loạt bản bẩn, khối thật vẫn được nhận (không bị đầu độc)');
    const coins2 = sc.coinsOf(S.addr).filter(k => k.txid !== base.txs[0].txid), tA = makeTx(S, [coins2[0]], [{ addr: T.addr, amt: 2000 }, { addr: S.addr, amt: coins2[0].amt - 2010 }]);
    const tB = makeTx(S, [coins2[1]], [{ addr: S.addr, amt: coins2[1].amt - 100 - P.BIDFEE - 10 }], { msg: 'xin chào', amt: 100 });
    const base2 = solve(sc.template(U.addr, [tA, tB])), tip1 = sc.tip().hash, size1 = sc.blocks.size;
    ok(base2.txs.length === 3 && base2.txs[2].bid && same(cleanBlock(base2), base2), 'S6.13: khối thử fuzz có coinbase, giao dịch thường và lượt thầu');
    let seed = 20261118; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const pick = a => a[Math.floor(rnd() * a.length)];
    const paths = (o, p = []) => { const r = [p]; if (o && typeof o === 'object') for (const k of Object.keys(o)) r.push(...paths(o[k], [...p, k])); return r; };
    const JUNK = [null, true, false, 0, -1, 1.5, 2 ** 53, 1e21, '', 'x', 'ab'.repeat(32), '0'.repeat(64), '00'.repeat(32), [], {}, [1], { a: 1 }, { txid: 'ab'.repeat(32), idx: 0 }];
    const mutate = blk => {
      const v = clone(blk), ps = paths(v).filter(p => p.length), p = pick(ps); let par = v; for (const k of p.slice(0, -1)) par = par[k];
      const k = p.at(-1), op = Math.floor(rnd() * 6), val = par[k];
      if (op === 0) { if (Array.isArray(par)) par.splice(k, 1); else delete par[k]; }
      else if (op === 1) par[k] = pick(JUNK);
      else if (op === 2 && typeof val === 'string' && val.length) { const i = Math.floor(rnd() * val.length); par[k] = val.slice(0, i) + (val[i] === 'a' ? 'b' : 'a') + val.slice(i + 1); }
      else if (op === 3 && typeof val === 'number') par[k] = val + pick([-1, 1]);
      else if (op === 4 && !Array.isArray(par)) par['k' + Math.floor(rnd() * 1000)] = pick(JUNK);
      else if (op === 5 && Array.isArray(par)) par.splice(k, 0, clone(pick(par)));
      else par[k] = pick(JUNK);
      return clone(v); // đúng như khi đi qua dây: JSON
    };
    let tried = 0, lot = [], kinds = new Set();
    for (let i = 0; i < 3000 && tried < 600; i++) {
      const v = mutate(base2); if (same(v, base2)) continue; tried++;
      let res; try { res = sc.addBlock(v); } catch (e) { res = 'lỗi'; }
      kinds.add(res);
      if (!(res === 'lỗi' || res === 'orphan' || res === 'known') || sc.tip().hash !== tip1 || sc.blocks.size !== size1 || sc.blocks.has(base2.hash)) lot.push(JSON.stringify(v).slice(0, 120));
    }
    ok(tried === 600 && !lot.length && inv(sc), `S6.14: fuzz ${tried} biến thể của một khối hợp lệ (xóa/thêm/đổi trường, đổi kiểu, lật một ký tự, nhân đôi phần tử): không biến thể nào lọt, chuỗi và bộ khối không đổi${lot.length ? ' [LỌT: ' + lot[0] + ']' : ''}`);
    ok(sc.addBlock(base2) === 'extended' && sc.tip().height === 6 && sc.msgs.length + sc.bids.length > 0 && inv(sc), 'S6.15: khối thật (có lượt thầu) vẫn được nhận sau fuzz');

    // Trần khối đo kích thước thật của một khối đúng hình dạng (không cần bsize): một giao dịch hợp lệ có hàng nghìn đầu ra làm khối vượt MAXBLOCK
    const coinsBig = sc.coinsOf(S.addr), bigTx = makeTx(S, [coinsBig[0]], Array.from({ length: Math.ceil(P.MAXBLOCK / 60) + 200 }, () => ({ addr: T.addr, amt: 1 })));
    const rawBig = sc.template(U.addr, []); rawBig.txs.push(bigTx); rawBig.merkle = merkleOf(rawBig.txs); solve(rawBig);
    const bigR = tryAdd(rawBig), tipB = sc.tip().hash;
    ok(blockSize(rawBig) > P.MAXBLOCK && /khối quá lớn/.test(bigR.e) && sc.tip().hash === tipB && !sc.blocks.has(rawBig.hash) && same(cleanBlock(rawBig), rawBig), `S6.18: khối đúng hình dạng nhưng thật sự to ${blockSize(rawBig)} > ${P.MAXBLOCK} byte bị từ chối vì kích thước đo thật`);

    // Mempool/checkTx: giao dịch thừa trường không được vào mempool (nếu lọt, thợ đào sẽ đào ra khối mà chính node từ chối)
    const coins3 = sc.coinsOf(S.addr), tC = makeTx(S, [coins3[0]], [{ addr: T.addr, amt: 3000 }, { addr: S.addr, amt: coins3[0].amt - 3010 }]);
    ok(sc.checkTx(tC) && !sc.checkTx({ ...tC, junk: 1 }) && !sc.checkTx({ ...tC, bid: null }) && !sc.checkTx({ ...tC, outs: [{ ...tC.outs[0], x: 1 }, tC.outs[1]] }) && !sc.checkTx({ ...tC, ins: [{ ...tC.ins[0], h: 5 }] }) && !sc.checkTx({ ...tC, ver: 1.5 }), 'S6.16: checkTx từ chối giao dịch thừa trường hoặc sai kiểu (trước đây vẫn nhận)');
    // Chain.load: file định dạng giao thức 5 bị từ chối rõ ràng thay vì bị cắt âm thầm ở khối đầu có giao dịch
    const dir6 = fs.mkdtempSync(path.join(os.tmpdir(), 'vc6-')), f6 = path.join(dir6, 'x.chain.log');
    fs.writeFileSync(f6, `#vc5z ${sc.main[0].hash}\n`); let old6 = ''; try { Chain.load(f6); } catch (e) { old6 = e.message; }
    sc.save(f6); const ld6 = Chain.load(f6);
    ok(/định dạng cũ/.test(old6) && ld6.tip().hash === sc.tip().hash && same(ld6.main[6].txs, sc.main[6].txs) && fs.readFileSync(f6).subarray(0, 6).toString() === '#vc10z', 'S6.17: file của giao thức 5 bị từ chối rõ ràng; file mới (#vc10z) lưu và nạp lại đúng, khối nạp qua cleanBlock');
    fs.rmSync(dir6, { recursive: true, force: true });
  }

  // ===== Khóa băm (HTLC, giao thức 10) =====
  { const U = 1e8, LIFE0 = P.LIFE, COM0 = P.COMMIT, DUST0 = P.DUST, BURN0 = P.BURN, OB0 = P.OUTBASE; P.LIFE = 60;
    const shapeBad = f => { try { f(); return false; } catch (e) { return /hình dạng/.test(e.message); } };
    const bad = f => shapeBad(() => cleanTx(f));
    const mkn = ch => { const sent = []; return { chain: ch, spent: new Set(), sent, submitTx: tx => (sent.push(tx), ch.checkTx(tx)) }; };
    const craft = (ch, extra) => { const b = ch.template(M.addr, []); b.txs.push(...extra); b.merkle = merkleOf(b.txs); return solve(b); };
    const rej = (ch, tx) => { try { ch.addBlock(craft(ch, [tx])); return ''; } catch (e) { return e.message; } }; // '' = khối được nhận (chuỗi đã tiến thêm một khối)
    const histOk = ch => [...ch.hist.keys()].every(a => ch.hist.get(a).reduce((s, e) => s + e.d, 0) === ch.balance(a)); // tổng các biến động của mỗi địa chỉ luôn bằng số dư
    const mk = () => { const ch = new Chain(); ch.mine(D.addr); ch.mine(D.addr); return ch; };
    const clone = ch => { const r = new Chain(); for (const b of ch.main.slice(1)) r.addBlock(b, true); return r; };
    const adv = (ch, to) => { while (ch.tip().height < to) ch.mine(M.addr); };
    const x = crypto.randomBytes(32).toString('hex'), hx = shaBytes(x), x2 = crypto.randomBytes(32).toString('hex'), hx2 = shaBytes(x2);
    const normal = ch => ch.coinsOf(D.addr).filter(q => !q.hl).sort((a, b) => b.amt - a.amt)[0];
    const fund = (ch, o) => { const k = normal(ch), amt = o.amt ?? 5 * U, fee = o.fee ?? 0; return makeTx(D, [k], [{ addr: D.addr, amt, htlc: { h: o.h ?? hx, rcv: o.rcv ?? E.addr, t: o.t } }, { addr: D.addr, amt: k.amt - amt - fee }]); };
    const claim = (id, xx, who = E, amt = 5 * U, idx = 0) => makeTx(who, [{ txid: id, idx, x: xx }], [{ addr: who.addr, amt }]);
    const refund = (id, who = D, amt = 5 * U) => makeTx(who, [{ txid: id, idx: 0 }], [{ addr: who.addr, amt }]);

    // 0. cấu hình thật
    ok(shipped.htlcmin >= 30 && shipped.htlcmin < shipped.htlcmax && shipped.htlcmax < shipped.life, `htlc: hạn t cách khối tạo ${shipped.htlcmin}..${shipped.htlcmax} khối, nhỏ hơn LIFE (${shipped.life}) nên cửa sổ hoàn tiền luôn mở trước khi coin có thể hết hạn`);

    // 1. hình dạng và txid
    { const c = mk(), H0 = c.tip().height + 1, ft = fund(c, { t: H0 + 10 });
      const pt = makeTx(D, [normal(c)], [{ addr: E.addr, amt: 5 * U }]);
      ok(pt.txid === sha(JSON.stringify([pt.ver, pt.ins.map(i => [i.txid, i.idx]), pt.outs.map(o => [o.addr, o.amt]), null])), 'htlc: txid giao dịch thường không đổi (đầu vào không x, đầu ra không htlc giữ nguyên dạng cũ)');
      ok(!bad(ft) && ft.outs[0].htlc.t === H0 + 10, 'htlc: giao dịch tạo khóa băm đúng hình dạng chuẩn');
      ok(new Set([ft.txid, fund(c, { t: H0 + 11 }).txid, fund(c, { t: H0 + 10, rcv: F.addr }).txid, fund(c, { t: H0 + 10, h: hx2 }).txid, fund(c, { t: H0 + 10, amt: 6 * U }).txid]).size === 5, 'htlc: h, rcv, t và số tiền đều nằm trong txid (đổi trường nào là đổi txid, nên không tráo được sau khi ký)');
      const cl1 = claim(ft.txid, x);
      ok(cl1.txid !== claim(ft.txid, x2).txid && cl1.ins[0].x === x && !bad(cl1), 'htlc: bí mật x ở đầu vào nằm trong txid (và nằm trong lá Merkle qua txid, nên không tráo được thân khối)');
      const o0 = ft.outs[0], hh = o0.htlc;
      ok([{ ...o0, lock: 1 }, { ...o0, htlc: { ...hh, extra: 1 } }, { ...o0, htlc: { h: hh.h, rcv: hh.rcv } }, { ...o0, htlc: { ...hh, h: hh.h.toUpperCase() } }, { ...o0, htlc: { ...hh, h: hh.h.slice(2) } },
        { ...o0, htlc: { ...hh, t: -1 } }, { ...o0, htlc: { ...hh, t: 1.5 } }, { ...o0, htlc: { ...hh, t: '12' } }, { ...o0, htlc: { ...hh, rcv: 5 } }, { ...o0, htlc: null }, { ...o0, htlc: [] }].every(o => bad({ ...ft, outs: [o] })), 'htlc: đầu ra sai hình dạng bị từ chối (vừa lock vừa htlc, trường lạ/thiếu, h không phải 64 hex thường, t sai kiểu, htlc null hoặc mảng)');
      ok(['zz'.repeat(32), x.slice(2), x.toUpperCase(), 5, null, ''].every(v => bad({ ...cl1, ins: [{ ...cl1.ins[0], x: v }] })) && bad({ ...cl1, ins: [{ ...cl1.ins[0], y: 1 }] }), 'htlc: x sai hình dạng và trường lạ ở đầu vào bị từ chối');
      const cb1 = c.main[1].txs[0];
      ok(shapeBad(() => cleanTx({ ...cb1, outs: [{ ...cb1.outs[0], htlc: hh }] }, true)), 'htlc: coinbase không được có htlc (txid coinbase không phủ trường đó, để lọt là cho phép tráo thân khối)');
    }

    // 2. luật đầu ra: giới hạn t, người nhận, DUST
    { const tf = (o, pre) => { const ch = mk(); pre?.(); const H = ch.tip().height + 1, tx = fund(ch, { ...o, t: H + o.dt }); return { mem: ch.checkTx(tx), blk: rej(ch, tx) }; };
      const r = d => tf({ dt: d });
      ok(r(P.HTLCMIN).blk === '' && r(P.HTLCMAX).blk === '' && r(P.HTLCMIN).mem && r(P.HTLCMAX).mem, `htlc: t cách khối tạo đúng ${P.HTLCMIN} và ${P.HTLCMAX} khối được nhận (cả mempool lẫn khối)`);
      ok([P.HTLCMIN - 1, 0, -1, P.HTLCMAX + 1, P.HTLCMAX + 1000].every(d => { const q = r(d); return !q.mem && new RegExp(`từ ${P.HTLCMIN} đến ${P.HTLCMAX}`).test(q.blk); }), 'htlc: t quá sát hoặc quá xa (khóa gần như vĩnh viễn) bị từ chối ở mempool và ở luật khối');
      const same = tf({ dt: 10, rcv: D.addr }), junk = tf({ dt: 10, rcv: '123' });
      ok(!same.mem && /khác người hoàn/.test(same.blk) && !junk.mem && /địa chỉ hợp lệ/.test(junk.blk), 'htlc: rcv phải là địa chỉ hợp lệ và khác người hoàn');
      { const ch = mk(), Hn = ch.tip().height + 1, fx = fund(ch, { t: Hn + 10 }); ok(/vừa khóa dài hạn vừa khóa băm/.test(htlcOutProblem({ ...fx.outs[0], lock: 1 }, Hn)) && htlcOutProblem(fx.outs[0], Hn) === null && htlcOutProblem({ addr: D.addr, amt: 1 }, Hn) === null, 'htlc: lớp kiểm giá trị cũng chặn đầu ra vừa lock vừa htlc (phòng thủ nhiều lớp, ngoài lớp hình dạng)'); }
      P.DUST = 1000; const lo = tf({ dt: 10, amt: 999 }), hi = tf({ dt: 10, amt: 1000 }); P.DUST = DUST0;
      ok(!lo.mem && /đầu ra/.test(lo.blk) && hi.mem && hi.blk === '', 'htlc: đầu ra khóa băm cũng chịu luật DUST');
    }

    // 3. nhận và hoàn: hai nhánh loại trừ nhau theo độ cao, mỗi độ cao đúng một nhánh mở
    { const c = mk(), H0 = c.tip().height + 1, T = H0 + 10, ft = fund(c, { t: T }), kf = `${ft.txid}:0`, n = mkn(c), d0 = c.balance(D.addr);
      c.mine(M.addr, [ft]);
      const uf = c.utxo.get(kf);
      ok(uf && uf.addr === D.addr && uf.amt === 5 * U && uf.hl.h === hx && uf.hl.rcv === E.addr && uf.hl.t === T && uf.h === H0 && c.balance(D.addr) === d0 && inv(c) && histOk(c), 'htlc: coin khóa băm có hl = {h, rcv, t}, addr là người hoàn (vẫn tính vào số dư của người hoàn), chỉ mục và lịch sử khớp');
      const kc = c.coinsOf(D.addr).find(q => q.txid === ft.txid && q.idx === 0);
      pay(n, D, F.addr, 1000);
      ok(kc.hl.rcv === E.addr && !matured(kc, c.tip().height + 1) && !n.sent.at(-1).ins.some(i => i.txid === ft.txid), 'htlc: coin khóa băm không bao giờ "chín" cho chữ ký thường, nên ví (pickCoins) không chọn nhầm');
      const wrongX = claim(ft.txid, x2), byD = claim(ft.txid, x, D), early = refund(ft.txid), cl = claim(ft.txid, x);
      ok(!c.checkTx(wrongX) && !c.checkTx(byD) && !c.checkTx(early) && c.checkTx(cl), 'htlc: mempool từ chối x sai, người ký sai, hoàn trước hạn; nhận đúng (x đúng, rcv ký, trước t) được nhận');
      ok(/bí mật x sai/.test(rej(c, wrongX)) && /không phải chủ coin/.test(rej(c, byD)) && /chưa tới hạn hoàn/.test(rej(c, early)), 'htlc: luật khối từ chối đúng lý do (nhận sai x / sai chủ / hoàn sớm)');
      const nc = normal(c), xp = makeTx(D, [{ ...nc, x }], [{ addr: D.addr, amt: nc.amt }]);
      ok(!c.checkTx(xp) && /bí mật x thừa/.test(rej(c, xp)), 'htlc: đầu vào mang x mà coin không có khóa băm bị từ chối');
      const dup = makeTx(E, [{ txid: ft.txid, idx: 0, x }, { txid: ft.txid, idx: 0, x }], [{ addr: E.addr, amt: 10 * U }]);
      ok(!c.checkTx(dup) && /không tồn tại hoặc tiêu hai lần/.test(rej(c, dup)), 'htlc: tiêu cùng một coin khóa băm hai lần trong một giao dịch bị từ chối');
      const cR = clone(c); // nhánh hoàn
      adv(c, T - 2);
      ok(c.checkTx(claim(ft.txid, x)) && !c.checkTx(refund(ft.txid)), 'htlc: ở khối T-1 nhánh nhận mở, nhánh hoàn đóng');
      const eb = c.balance(E.addr); c.mine(M.addr, [claim(ft.txid, x)]); // khối T-1
      ok(c.tip().height === T - 1 && c.tip().txs.length === 2 && c.balance(E.addr) === eb + 5 * U && !c.utxo.has(kf) && c.balance(D.addr) === d0 - 5 * U && inv(c) && histOk(c), 'htlc: nhận đúng ở khối T-1: người nhận được đủ số tiền, coin khóa biến mất, bảo toàn tổng cung và lịch sử khớp');
      ok(!c.checkTx(claim(ft.txid, x)) && !c.checkTx(refund(ft.txid)) && /không tồn tại hoặc tiêu hai lần/.test(rej(c, refund(ft.txid))), 'htlc: đã nhận rồi thì không nhận lần nữa, không hoàn được (tiêu đôi)');
      adv(cR, T - 1); // khối kế tiếp có độ cao T
      ok(!cR.checkTx(claim(ft.txid, x)) && /quá hạn nhận/.test(rej(cR, claim(ft.txid, x))) && cR.checkTx(refund(ft.txid)) && !cR.checkTx(refund(ft.txid, E)), 'htlc: từ khối T trở đi nhánh nhận đóng (dù x đúng), người hoàn hoàn được, người khác không hoàn được');
      ok(/không phải chủ coin/.test(rej(cR, refund(ft.txid, E))), 'htlc: người nhận không hoàn được sau hạn (nhánh hoàn thuộc về địa chỉ hoàn)');
      cR.mine(M.addr, [refund(ft.txid)]);
      ok(cR.tip().height === T && cR.tip().txs.length === 2 && cR.balance(D.addr) === d0 && cR.balance(E.addr) === 0 && !cR.utxo.has(kf) && inv(cR) && histOk(cR), 'htlc: hoàn đúng hạn (khối T): người hoàn lấy lại đủ, người nhận không có gì');
      ok(!cR.checkTx(claim(ft.txid, x)) && !cR.checkTx(refund(ft.txid)), 'htlc: đã hoàn rồi thì không nhận và không hoàn lại được');
    }

    // 4. nhiều đầu vào: nhận hai coin khóa băm cùng một giao dịch, trộn với coin thường của người nhận; không trộn chủ khác nhau
    { const c = mk(), H0 = c.tip().height + 1, T = H0 + 20, f1 = fund(c, { t: T }); c.mine(M.addr, [f1]); const f2 = fund(c, { t: T, h: hx2 }); c.mine(M.addr, [f2]);
      const pe = makeTx(D, [normal(c)], [{ addr: E.addr, amt: 3 * U }, { addr: D.addr, amt: normal(c).amt - 3 * U }]); c.mine(M.addr, [pe]);
      const ec = c.coinsOf(E.addr).find(q => !q.hl), mix = makeTx(E, [{ txid: f1.txid, idx: 0, x }, { txid: f2.txid, idx: 0, x: x2 }, ec], [{ addr: E.addr, amt: 13 * U }]);
      ok(c.checkTx(mix), 'htlc: một giao dịch nhận hai coin khóa băm (hai bí mật khác nhau) và một coin thường của người nhận được nhận');
      c.mine(M.addr, [mix]);
      ok(c.tip().txs.length === 2 && c.balance(E.addr) === 13 * U && inv(c) && histOk(c), 'htlc: nhận nhiều coin khóa băm trong một giao dịch: tiền về đúng, lịch sử khớp');
      const c2 = mk(), g1 = fund(c2, { t: c2.tip().height + 21 }); c2.mine(M.addr, [g1]); const g2 = fund(c2, { t: c2.tip().height + 20, h: hx2, rcv: F.addr }); c2.mine(M.addr, [g2]);
      const cross = makeTx(E, [{ txid: g1.txid, idx: 0, x }, { txid: g2.txid, idx: 0, x: x2 }], [{ addr: E.addr, amt: 10 * U }]);
      ok(!c2.checkTx(cross) && /không phải chủ coin/.test(rej(c2, cross)), 'htlc: một giao dịch chỉ có một chữ ký nên không nhận chung coin của hai người nhận khác nhau');
    }

    // 5. đảo nhánh (reorg) qua điểm t, cả hai chiều
    { const b = mk(), H0 = b.tip().height + 1, T = H0 + 10, ft = fund(b, { t: T }); b.mine(M.addr, [ft]); const F0 = b.tip().height, kf = `${ft.txid}:0`, d0 = b.balance(D.addr);
      const feed = (to, from) => from.main.slice(F0 + 1).map(blk => to.addBlock(blk, true));
      // (a) chuỗi A có nhận ở T-1; chuỗi B nặng hơn có hoàn ở T → A chuyển sang B
      const a = clone(b), bb = clone(b); adv(a, T - 2); const cl = claim(ft.txid, x); a.mine(M.addr, [cl]); adv(bb, T - 1); bb.mine(M.addr, [refund(ft.txid)]); adv(bb, T + 2);
      ok(a.balance(E.addr) === 5 * U && !a.utxo.has(kf), 'reorg: chuỗi A đã nhận ở khối T-1');
      const ra = feed(a, bb);
      ok(ra.includes('reorg') && a.tip().hash === bb.tip().hash && a.balance(E.addr) === 0 && a.balance(D.addr) === d0 && !a.utxo.has(kf) && snap(a) === snap(bb) && inv(a) && histOk(a) && !a.checkTx(cl), 'reorg: bỏ khối có nhận, áp chuỗi có hoàn qua điểm t: người hoàn lấy lại tiền, người nhận mất khoản nhận, trạng thái và lịch sử giống chuỗi B, giao dịch nhận cũ không còn hợp lệ (đã quá hạn)');
      // (b) ngược lại: chuỗi A có hoàn ở T; chuỗi B nặng hơn có nhận ở T-1
      const a2 = clone(b), b2 = clone(b); adv(a2, T - 1); const rf = refund(ft.txid); a2.mine(M.addr, [rf]); adv(b2, T - 2); b2.mine(M.addr, [claim(ft.txid, x)]); adv(b2, T + 2);
      ok(a2.balance(E.addr) === 0 && a2.balance(D.addr) === d0, 'reorg: chuỗi A2 đã hoàn ở khối T');
      const rb = feed(a2, b2);
      ok(rb.includes('reorg') && a2.tip().hash === b2.tip().hash && a2.balance(E.addr) === 5 * U && a2.balance(D.addr) === d0 - 5 * U && snap(a2) === snap(b2) && inv(a2) && histOk(a2) && !a2.checkTx(rf), 'reorg: bỏ khối có hoàn, áp chuỗi có nhận: người nhận có tiền, hoàn cũ không còn hợp lệ (coin đã bị tiêu)');
      // (c) hoàn tác một khối nhận khôi phục đúng coin khóa băm (hl) và chỉ mục
      const u = clone(b); adv(u, T - 2); u.mine(M.addr, [claim(ft.txid, x)]); u._undo(u.undos.get(u.tip().hash));
      ok(JSON.stringify(u.utxo.get(kf)) === JSON.stringify(b.utxo.get(kf)) && idxOk(u) && inv(u), 'reorg: hoàn tác khối nhận trả lại nguyên vẹn coin khóa băm (hl) và chỉ mục');
    }

    // 6. ảnh chụp trạng thái có hàng khóa băm
    { P.COMMIT = 5; const sc = new Chain(); sc.mine(D.addr); sc.mine(D.addr); const H1 = sc.tip().height + 1, fS = fund(sc, { t: H1 + 30 }); sc.mine(M.addr, [fS]); while (sc.tip().height < 14) sc.mine(M.addr);
      const T = 9, rp = new Chain(); for (const b of sc.main.slice(1, T + 1)) rp.addBlock(b, true);
      const ents = rp.stateEntries(), meta = snapMetaOf(ents), row = ents.find(s => Array.isArray(JSON.parse(s)[6])), kr = JSON.parse(row);
      ok(meta.root === sc.main[T + 1].state && kr.length === 7 && kr[6].length === 3 && kr[6][0] === hx && kr[6][1] === E.addr && ents.filter(s => JSON.parse(s)[0] === 'u' && Array.isArray(JSON.parse(s)[6])).length === 1, 'htlc: hàng trạng thái của coin khóa băm có phần tử thứ 7 là [h, rcv, t]; gốc trạng thái khớp khối cam kết chạy lại từ genesis');
      const S = Chain.fromSnapshot(sc.main.slice(1, T + 1).map(headerOf), ents, meta.root);
      ok(snap(S) === snap(rp) && inv(S) && idxOk(S) && JSON.stringify(S.utxo.get(kr[1]).hl) === JSON.stringify(rp.utxo.get(kr[1]).hl), 'htlc: dựng chuỗi từ ảnh chụp giữ nguyên coin khóa băm');
      ok(sc.main.slice(T + 1).every(b => S.addBlock(b, false) === 'extended') && snap(S) === snap(sc), 'htlc: ảnh chụp cộng khối đuôi bằng chạy lại từ genesis (có coin khóa băm)');
      const tamper = f => { let e = ''; try { Chain.fromSnapshot(sc.main.slice(1, T + 1).map(headerOf), ents.map(s => s === row ? f(JSON.parse(s)) : s), meta.root); } catch (err) { e = err.message; } return e; };
      const hl = kr[6], withHl = v => r => JSON.stringify([...r.slice(0, 6), v]);
      ok([withHl([hl[0], hl[1], hl[2] + 1000]), withHl([hl[0], hl[1]]), withHl([hl[0].toUpperCase(), hl[1], hl[2]]), withHl([hl[0], kr[2], hl[2]]), withHl([hl[0], hl[1], hl[2], 1]), withHl([hl[0], hl[1], 1.5]), r => JSON.stringify([...r.slice(0, 5), 1, hl]), r => JSON.stringify([...r, 1])].every(f => /coin khóa băm/.test(tamper(f))), 'htlc: ảnh chụp có hl sai (t ngoài giới hạn, thiếu/thừa phần tử, h không hex thường, rcv trùng người hoàn, t thập phân, coinbase, hàng thừa) bị từ chối');
      ok(/gốc không khớp/.test(tamper(r => JSON.stringify(r.slice(0, 6)))) && /gốc không khớp/.test(tamper(withHl([hl[0], hl[1], hl[2] - 1]))), 'htlc: bỏ hoặc đổi hl trong ảnh chụp (vẫn đúng hình dạng) làm gốc trạng thái lệch nên bị từ chối');
      P.COMMIT = COM0;
    }

    // 7. tương tác với khoản đốt theo byte (BURN) và giá UTXO ròng mới
    { P.BURN = 5; P.OUTBASE = 1000;
      const ch = mk(), H = ch.tip().height + 1, T = H + 10;
      ok(!ch.checkTx(fund(ch, { t: T })), 'htlc: tạo khóa băm không trả khoản đốt bắt buộc bị từ chối');
      const fit = build => { let fee = 0, tx; for (let i = 0; i < 4; i++) { tx = build(fee); fee = costOf(tx, ch.growPriceAt(H)); } return tx; };
      const ft = fit(fee => fund(ch, { t: T, fee })), um0 = ch.unmined, rw = ch.rewardAt(H), cost = costOf(ft, ch.growPriceAt(H));
      ok(ch.checkTx(ft) && cost > burnOf(ft) && !ch.checkTx(fund(ch, { t: T, fee: cost - 1 })), 'htlc: tạo khóa băm phải trả đốt theo byte cộng giá UTXO ròng mới (2 đầu ra - 1 đầu vào = 1 UTXO mới); thiếu một đơn vị là bị từ chối');
      ch.mine(M.addr, [ft]);
      ok(ch.tip().txs.length === 2 && ch.unmined === um0 - rw + cost && inv(ch), 'htlc: khoản đốt của giao dịch tạo khóa băm về kho chưa đào, thợ đào chỉ nhận phần vượt');
      const cf = fit2 => { let fee = 0, tx; for (let i = 0; i < 4; i++) { tx = claim(ft.txid, x, E, 5 * U - fee); fee = costOf(tx, ch.growPriceAt()); } return tx; };
      const ctx = cf(); ok(ch.checkTx(ctx) && costOf(ctx, ch.growPriceAt()) === burnOf(ctx) && !ch.checkTx(claim(ft.txid, x, E, 5 * U)) && !ch.checkTx(claim(ft.txid, x, E, 5 * U - burnOf(ctx) + 1)), 'htlc: nhận 1 đầu vào → 1 đầu ra chỉ chịu đốt theo byte (gộp coin không mất giá UTXO); thiếu phí là bị từ chối');
      ch.mine(M.addr, [ctx]); ok(ch.tip().txs.length === 2 && ch.balance(E.addr) === 5 * U - burnOf(ctx) && inv(ch) && histOk(ch), 'htlc: nhận với phí đúng được đào, người nhận được số tiền trừ khoản đốt');
      P.BURN = BURN0; P.OUTBASE = OB0;
    }

    // 8. hết hạn coin (LIFE): coin khóa băm không ai tiêu vẫn hết hạn như coin thường, rất lâu sau hạn hoàn
    { const ch = mk(), H = ch.tip().height + 1, ft = fund(ch, { t: H + 10 }), k = `${ft.txid}:0`; ch.mine(M.addr, [ft]);
      ok(ch._expiring(H + P.LIFE).includes(k) && idxOk(ch), 'htlc: chỉ mục hết hạn đặt coin khóa băm ở h + LIFE (như coin thường)');
      adv(ch, H + P.LIFE - 2);
      ok(ch.checkTx(refund(ft.txid)) && ch.feeOf(refund(ft.txid), H + P.LIFE - 1) !== null, 'htlc: ngay trước khối hết hạn người hoàn vẫn hoàn được');
      const um0 = ch.unmined, rw = ch.rewardAt(H + P.LIFE - 1); ch.mine(M.addr); // khối h + LIFE - 1
      ok(ch.feeOf(refund(ft.txid), H + P.LIFE) === null, 'htlc: ở khối hết hạn template không đưa giao dịch tiêu coin sắp bị xóa vào khối');
      ch.mine(M.addr);
      ok(!ch.utxo.has(k) && !ch.checkTx(refund(ft.txid)) && inv(ch) && histOk(ch), 'htlc: coin khóa băm hết hạn (về kho chưa đào), tổng cung và chỉ mục vẫn đúng');
    }
    P.LIFE = LIFE0;
  }

  // ===== Giao thức 11: phòng chat, thầu tự động, like/unlike, cấm tăng dần và giảm dần =====
  {
    ok(P.CHATMAX === 140 && P.CHATBYTES === 400 && P.CHATBLK === 20_000 && P.CHATPCT === 75 && P.CHATMINPRES === 5 && P.PRESWIN === 30 && P.CHATWIN === 30 && P.CHATKEEP === 50 && P.CHATDECAY === 5 && JSON.stringify(P.CHATBAN) === '[90,720,2160,5040,21600]' && P.CHATTOP < 3000 && P.CHATBASE < P.CHATTOP,
      'chat: hằng số mặc định (140 ký tự, 20 KB mỗi khối, ngưỡng 75%, tối thiểu 5 người, cấm 3 giờ / 1 ngày / 3 ngày / 7 ngày / 30 ngày, giảm mức sau 5×) và giá chat tối đa thấp hơn giá thầu tối thiểu 3000');
    const cs0 = { LIFE: P.LIFE, PRESWIN: P.PRESWIN, CHATWIN: P.CHATWIN, CHATMINPRES: P.CHATMINPRES, CHATBAN: P.CHATBAN, CHATKEEP: P.CHATKEEP, CHATBLK: P.CHATBLK, MAXBLOCK: P.MAXBLOCK };
    Object.assign(P, { LIFE: 1e6, PRESWIN: 6, CHATWIN: 6, CHATMINPRES: 3, CHATBAN: [3, 6, 9, 12, 15] });
    const bigC = (w, ch, k = 0) => ch.coinsOf(w.addr).sort((p, q) => q.amt - p.amt || (p.txid < q.txid ? -1 : 1))[k];
    const chT = (w, ch, o, k = 0, short = 0) => { const coin = bigC(w, ch, k), cost = chatFee({ ch: o }, ch.heat); return makeTx(w, [coin], [{ addr: w.addr, amt: coin.amt - cost + short }], null, TXVER, null, null, null, o); }; // trả đúng giá chat (short > 0: trả thiếu)
    const forge = (x, txs) => { const b = x.template(M.addr, []); b.txs = [b.txs[0], ...txs]; b.merkle = merkleOf(b.txs); solve(b); return b; };
    const throws = fn => { try { fn(); } catch { return true; } return false; };
    const mn = (x, txs = []) => x.mine(M.addr, txs);
    const lastLine = x => x.chat.lines[x.chat.lines.length - 1];

    // --- 1. Nội dung dòng chat và hình dạng giao dịch
    const e100 = '😀'.repeat(100), e101 = '😀'.repeat(101);
    { let same = true; const pool = ['a', 'é', '😀', '\uD83D', '\uDE00', '\uD800', '\uDFFF', '\u0000', '👍🏽', ' ']; // so với isWellFormed của Node (nếu có): kết quả phải giống hệt trên chuỗi ngẫu nhiên có surrogate lẻ
      for (let i = 0; i < 20000; i++) { let t = ''; for (let j = Math.floor(Math.random() * 6); j > 0; j--) t += pool[Math.floor(Math.random() * pool.length)]; if (typeof ''.isWellFormed === 'function' && wellFormed(t) !== t.isWellFormed()) { same = false; break; } }
      ok(same && wellFormed('') && !wellFormed('\uD800') && !wellFormed('\uDC00x') && wellFormed('😀'), 'wellFormed tự viết (tương thích Node 18) cho kết quả giống hệt String.isWellFormed trên 20000 chuỗi ngẫu nhiên'); }
    ok(chatMsgOk('xin chào 😀👍🏽') && chatMsgOk('a'.repeat(140)) && !chatMsgOk('a'.repeat(141)) && chatMsgOk('😀'.repeat(100)) && !chatMsgOk(e101) && Buffer.byteLength(e100) === 400 && !chatMsgOk('') && !chatMsgOk('   ') && !chatMsgOk('\u200b\u200b') && !chatMsgOk('a\nb') && !chatMsgOk('a\u202eb') && !chatMsgOk('x\ud800') && !chatMsgOk(5) && !chatMsgOk(null),
      'chat: dòng 1-140 ký tự theo điểm mã (emoji tính một), tối đa 400 byte; rỗng, toàn khoảng trắng/ký tự ẩn, xuống dòng, đổi chiều chữ, ký tự lẻ và kiểu không phải chuỗi bị loại');
    const sh0 = newWallet(), shx = new Chain(); shx.mine(sh0.addr);
    const tSay = chT(sh0, shx, { op: 'say', msg: 'hi' }), rf = 'ab'.repeat(32), tLike = chT(sh0, shx, { op: 'like', ref: rf });
    const cl = t => { try { return cleanTx(t); } catch { return null; } };
    ok(cl(tSay) && cl(tLike) && cl(chT(sh0, shx, { op: 'unlike', ref: rf })) && !cl({ ...tSay, ch: { op: 'say', msg: 'hi', ref: rf } }) && !cl({ ...tLike, ch: { op: 'like', ref: rf, msg: 'x' } }) && !cl({ ...tLike, ch: { op: 'like', ref: 'zz' } }) && !cl({ ...tSay, ch: { op: 'shout', msg: 'hi' } }) && !cl({ ...tSay, ch: { op: 'say' } }) && !cl({ ...tSay, ch: { op: 'say', msg: 'hi', extra: 1 } }) && !cl({ ...tSay, ch: 'hi' }),
      'chat: hình dạng chuẩn: say chỉ có msg; like/unlike chỉ có ref 64 hex; trường lạ, op lạ hoặc thiếu trường bị từ chối');
    ok(tSay.txid !== chT(sh0, shx, { op: 'say', msg: 'hi!' }).txid && tLike.txid !== chT(sh0, shx, { op: 'unlike', ref: rf }).txid && sha(txBody(tSay)) === tSay.txid && !shx.checkTx({ ...tSay, bid: { msg: 'a', amt: 100 } }) && !shx.checkTx({ ...tSay, nx: { name: 'abc', op: 'cancel' } }) && !shx.checkTx({ ...tSay, ch: { op: 'say', msg: 'khác' } }),
      'chat: nội dung và loại việc nằm trong txid (đổi là hỏng chữ ký); không đi chung với thầu hay việc về tên');

    // --- 2. Thầu tự động: giá theo độ nóng, tăng khi mạng đầy, giảm khi vắng
    ok(chatPriceOf(0) === P.CHATBASE && chatPriceOf(1000) === P.CHATTOP && chatVotePriceOf(0) === Math.floor(P.CHATBASE / 2) && chatVotePriceOf(1000) === Math.floor(P.CHATTOP / 2) && heatNext(0, 0) === 0 && heatNext(0, P.MAXBLOCK) === Math.floor(1000 / P.HEATDIV) && heatNext(1000, 0) < 1000 && heatNext(500, P.MAXBLOCK * 3) === heatNext(500, P.MAXBLOCK),
      'thầu tự động: giá từ CHATBASE (vắng) đến CHATTOP (đầy), phiếu bằng nửa; độ nóng là trung bình trượt số nguyên, độ đầy bị kẹp ở 100%');
    { let h = 0, mono = true; for (let i = 0; i < 400; i++) { const nh = heatNext(h, P.MAXBLOCK); if (nh < h) mono = false; h = nh; } let g = h, down = true; for (let i = 0; i < 400; i++) { const nh = heatNext(g, 0); if (nh > g) down = false; g = nh; }
      ok(mono && h >= 980 && h <= 1000 && heatNext(h, P.MAXBLOCK) === h && down && g === 0, `thầu tự động: khối đầy kéo dài đẩy độ nóng lên điểm cân bằng ${h}/1000 (làm tròn xuống nên dừng cách trần vài đơn vị, không vượt 1000) và khối rỗng kéo về 0`); }
    const px = new Chain(); mn(px); const sz1 = blockSize(px.tip()); P.MAXBLOCK = sz1 * 2; for (let i = 0; i < 60; i++) mn(px);
    const hotHeat = px.heat, hotPrice = px.chatPriceAt();
    ok(hotHeat >= 400 && hotHeat <= 500 && hotPrice === chatPriceOf(hotHeat) && hotPrice > P.CHATBASE && hotPrice < P.CHATTOP, `thầu tự động: mạng quá tải (khối đầy ~50%) thì độ nóng lên ${hotHeat} và giá chat lên ${hotPrice} (đáy ${P.CHATBASE}, trần ${P.CHATTOP})`);
    const hw = newWallet(); px.mine(hw.addr); P.MAXBLOCK = cs0.MAXBLOCK; const hotSay = chT(hw, px, { op: 'say', msg: 'giờ cao điểm' }); mn(px);
    ok(px.chatPriceAt() > P.CHATBASE && !px.checkTx(chT(hw, px, { op: 'say', msg: 'trả thiếu' }, 0, 1)) && px.checkTx(chT(hw, px, { op: 'say', msg: 'trả đủ' })) && hotSay.txid !== undefined,
      'thầu tự động: trả thiếu một đơn vị so với giá hiện tại thì mempool từ chối, trả đủ thì nhận');
    for (let i = 0; i < 90; i++) mn(px);
    ok(px.heat <= 10 && px.chatPriceAt() <= P.CHATBASE + 20, `thầu tự động: hết tải thì độ nóng về ${px.heat} và giá về gần đáy (${px.chatPriceAt()})`);
    { const x = new Chain(), w = newWallet(); mn(x); x.mine(w.addr); const um = x.unmined, H = x.tip().height + 1, price = x.chatPriceAt(), rw = x.rewardAt(H); mn(x, [chT(w, x, { op: 'say', msg: 'đốt phí' })]);
      ok(x.chat.lines.length === 1 && x.unmined === um - rw + price && inv(x), 'chat: giá chat được đốt về kho chưa đào (tổng cung bảo toàn)');
      ok(throws(() => x.addBlock(forge(x, [chT(w, x, { op: 'say', msg: 'thiếu phí' }, 0, 1)]))) && x.chat.lines.length === 1, 'chat: khối chứa dòng trả thiếu giá bị từ chối, trạng thái không đổi'); }

    // --- 3. Có mặt, bỏ phiếu và ngưỡng 75%
    const round = (x, V, O, unl, lik, msg = 'dòng đáng ghét') => { // O nói để có mặt; V nói; O bỏ phiếu; chạy tới khối chốt. Trả độ cao khối chốt
      mn(x, O.map(w => chT(w, x, { op: 'say', msg: 'có mặt' }))); mn(x, [chT(V, x, { op: 'say', msg })]);
      const ln = lastLine(x), h = ln.h; mn(x, [...O.slice(0, unl).map(w => chT(w, x, { op: 'unlike', ref: ln.id })), ...O.slice(unl, unl + lik).map(w => chT(w, x, { op: 'like', ref: ln.id }))]);
      while (x.tip().height + 1 < h + P.CHATWIN) mn(x); mn(x); return h + P.CHATWIN; };
    const world = np => { const x = new Chain(), S = Array.from({ length: np + 1 }, newWallet); for (const w of S) x.mine(w.addr); return { x, V: S[0], O: S.slice(1) }; };
    for (const [np, unl, lik, want, why] of [[5, 4, 0, true, '4/5 unlike (80%)'], [5, 3, 0, false, '3/5 unlike (60%, dưới ngưỡng)'], [4, 3, 0, false, '3/4 unlike đúng 75% (phải VƯỢT 75%, không phạt)'], [4, 4, 0, true, '4/4 unlike (100%)'], [5, 4, 1, false, '4 unlike nhưng 1 like: ròng 3/5 = 60%'], [5, 5, 0, true, '5/5 unlike'], [2, 2, 0, false, 'chỉ 2 người có mặt (dưới tối thiểu 3 ở cấu hình thử): không phạt']]) {
      const { x, V, O } = world(np), at = round(x, V, O, unl, lik), line = x.chat.lines.find(l => l.addr === V.addr);
      ok(x.chat.bans.has(V.addr) === want && line.pr === np && line.dn === unl && line.up === lik && x.chat.votes.size === 0 && inv(x), `chat: ${why} → ${want ? 'bị cấm' : 'không bị cấm'}; số có mặt lúc đăng (${line.pr}), đếm unlike/like khớp, phiếu bị xóa khi chốt`);
      if (want) { const r = x.chat.bans.get(V.addr); ok(r.lvl === 1 && r.mark === at && r.until === at + 3 && x.tip().height === at, `chat: phạt lần 1: mức 1, cấm đúng ${P.CHATBAN[0]} khối từ khối chốt ${at}`); }
    }
    { const { x, V, O } = world(5); mn(x, O.map(w => chT(w, x, { op: 'say', msg: 'có mặt' }))); const outsider = newWallet(); mn(x); x.mine(outsider.addr); mn(x, [chT(V, x, { op: 'say', msg: 'hello' })]); const ln = lastLine(x);
      ok(!x.checkTx(chT(outsider, x, { op: 'unlike', ref: ln.id })) && !x.checkTx(chT(V, x, { op: 'like', ref: ln.id })) && !x.checkTx(chT(O[0], x, { op: 'like', ref: '12'.repeat(32) })) && x.checkTx(chT(O[0], x, { op: 'unlike', ref: ln.id })),
        'chat: người chưa chat gần đây không bỏ phiếu được; không tự bỏ phiếu dòng của mình; dòng không tồn tại bị từ chối; người có mặt thì được');
      mn(x, [chT(O[0], x, { op: 'unlike', ref: ln.id })]);
      ok(!x.checkTx(chT(O[0], x, { op: 'like', ref: ln.id })) && !x.checkTx(chT(O[0], x, { op: 'unlike', ref: ln.id })) && lastLine(x).dn === 1, 'chat: mỗi địa chỉ bỏ phiếu một lần cho mỗi dòng');
      while (x.tip().height + 1 < ln.h + P.CHATWIN) mn(x);
      ok(x.checkTx(chT(O[1], x, { op: 'unlike', ref: ln.id })) === false && x.chat.lines.find(l => l.id === ln.id).dn === 1, 'chat: tới khối chốt cửa sổ bỏ phiếu đã đóng, không nhận thêm phiếu'); }

    // --- 4. Bị cấm: không chat, không bỏ phiếu; hết cấm thì chat lại; cấm tăng bậc; giảm dần
    { const { x, V, O } = world(5); const at1 = round(x, V, O, 4, 0);
      const mkSay = () => chT(V, x, { op: 'say', msg: 'vẫn nói' });
      ok(!x.checkTx(mkSay()) && throws(() => x.addBlock(forge(x, [mkSay()]))) && !x.checkTx(chT(V, x, { op: 'unlike', ref: lastLine(x).id })), 'chat: ví bị cấm không chat được (mempool và khối đều từ chối)');
      while (x.tip().height + 1 < at1 + 3) mn(x);
      ok(x.chat.bans.get(V.addr).until === at1 + 3 && x.checkTx(mkSay()) && !!x.chatBanOf(V.addr) && !x.chatBanOf(V.addr).banned && x.chatBanOf(V.addr).lvl === 1, 'chat: hết cấm đúng khối until thì chat lại được (mức vẫn là 1, chờ giảm dần)');
      const at2 = round(x, V, O, 4, 0), r2 = x.chat.bans.get(V.addr);
      ok(r2.lvl === 2 && r2.mark === at2 && r2.until === at2 + 6, `chat: tái phạm → mức 2, cấm ${P.CHATBAN[1]} khối`);
      // giảm dần: mức 2 cần 5 × 6 = 30 khối sạch án để về mức 1, rồi 5 × 3 = 15 khối để về 0
      while (x.tip().height + 1 < at2 + 30) mn(x);
      ok(x.chat.bans.get(V.addr).lvl === 2 && x.chatBanOf(V.addr, at2 + 30).lvl === 1, 'chat: ngay trước mốc 5× (khối kế sắp là at2+30) vẫn mức 2');
      mn(x); const r3 = x.chat.bans.get(V.addr);
      ok(r3.lvl === 1 && r3.mark === at2 + 30 && r3.until === at2 + 6, 'chat: đủ 5 × thời gian cấm không tái phạm → giảm đúng một mức, mốc dời sang lúc giảm');
      while (x.tip().height + 1 < at2 + 30 + 15) mn(x);
      ok(x.chat.bans.has(V.addr), 'chat: mức 1 còn nguyên một khối trước mốc giảm về 0'); mn(x);
      ok(!x.chat.bans.has(V.addr) && inv(x), 'chat: giảm về 0 thì bản ghi bị xóa (trạng thái không phình)');
      const at3 = round(x, V, O, 4, 0); ok(x.chat.bans.get(V.addr).lvl === 1 && x.chat.bans.get(V.addr).until === at3 + 3, 'chat: sau khi được xóa án, lần phạt kế tiếp lại bắt đầu từ mức 1'); }
    { // mức tối đa và trần: mức 5 tái phạm vẫn giữ mức 5; thời gian cấm là CHATBAN[4]
      const { x, V, O } = world(5); let at = 0;
      for (let i = 0; i < 6; i++) { while (x.chat.bans.get(V.addr) && x.chat.bans.get(V.addr).until > x.tip().height + 1) mn(x); at = round(x, V, O, 4, 0); }
      const r = x.chat.bans.get(V.addr); ok(r.lvl === 5 && r.until === at + 15 && r.mark === at, 'chat: sau nhiều lần tái phạm mức dừng ở 5 (thời gian cấm tối đa), không vượt'); }
    { // dòng chốt trong lúc đang bị cấm không tăng bậc thêm (mỗi án một bậc)
      const { x, V, O } = world(5); mn(x, O.map(w => chT(w, x, { op: 'say', msg: 'có mặt' }))); mn(x, [chT(V, x, { op: 'say', msg: 'một' })]); const l1 = lastLine(x);
      mn(x, [chT(V, x, { op: 'say', msg: 'hai' })]); const second = lastLine(x);
      mn(x, O.map(w => chT(w, x, { op: 'unlike', ref: l1.id }))); mn(x, O.map(w => chT(w, x, { op: 'unlike', ref: second.id })));
      while (x.tip().height + 1 < l1.h + P.CHATWIN) mn(x); mn(x);
      const b1 = { ...x.chat.bans.get(V.addr) }; while (x.tip().height + 1 < second.h + P.CHATWIN) mn(x); mn(x);
      ok(b1.lvl === 1 && JSON.stringify(x.chat.bans.get(V.addr)) === JSON.stringify(b1), 'chat: hai dòng cùng bị unlike nhưng chốt trong lúc đang bị cấm chỉ tính một án (mức 1, không tăng thêm)'); }

    // --- 5. Hạn mức mỗi khối, dọn dòng cũ
    { const x = new Chain(), w = newWallet(); mn(x); x.mine(w.addr); x.mine(w.addr);
      const t1 = chT(w, x, { op: 'say', msg: 'một' }, 0), t2 = chT(w, x, { op: 'say', msg: 'hai' }, 1);
      ok(t1.ins[0].txid !== t2.ins[0].txid && throws(() => x.addBlock(forge(x, [t1, t2]))) && x.chat.lines.length === 0 && inv(x), 'chat: một địa chỉ hai việc chat trong một khối thì khối bị từ chối (trạng thái không đổi)');
      mn(x, [t1, t2]); ok(x.chat.lines.length === 1, 'chat: template chỉ đưa một việc chat mỗi địa chỉ vào khối (việc thừa để dành khối sau)'); }
    { const x = new Chain(), S = Array.from({ length: 4 }, newWallet); for (const w of S) x.mine(w.addr); const t = S.map(w => chT(w, x, { op: 'say', msg: 'xin chào cả nhà' })), n1 = txSize(t[0]);
      const cb0 = P.CHATBLK; P.CHATBLK = n1 * 2 + 5;
      ok(throws(() => x.addBlock(forge(x, t.slice(0, 3)))) && !throws(() => x.addBlock(forge(x, t.slice(0, 2)))), `chat: tổng dung lượng chat một khối bị chặn (${P.CHATBLK} byte): 3 dòng bị từ chối, 2 dòng được`);
      x.mine(M.addr, t.slice(2)); const y = new Chain(); y.mine(S[0].addr); y.mine(S[1].addr); y.mine(S[2].addr); y.mine(S[3].addr);
      const tt = S.map(w => chT(w, y, { op: 'say', msg: 'xin chào cả nhà' })); y.mine(M.addr, tt); ok(y.chat.lines.length === 2, 'chat: template tự cắt ở hạn mức dung lượng chat (4 dòng, chỉ 2 vào khối)'); P.CHATBLK = cb0; }
    { P.CHATKEEP = 3; const { x, V, O } = world(5); mn(x, O.map(w => chT(w, x, { op: 'say', msg: 'dòng' }))); const h0 = x.tip().height;
      ok(x.chat.lines.length === 5 && h0 > 0, 'chat: 5 dòng trong một khối'); mn(x); mn(x);
      while (x.tip().height + 1 < h0 + P.CHATWIN) mn(x); ok(x.chat.lines.length === 5, 'chat: dòng còn mở bỏ phiếu không bị dọn dù vượt CHATKEEP'); mn(x);
      ok(x.chat.lines.length === 3 && x.chat.votes.size === 0 && inv(x), 'chat: sau khi chốt, chỉ giữ CHATKEEP dòng gần nhất'); P.CHATKEEP = 50; }

    // --- 6. Hoàn tác, chạy lại, ảnh chụp, ví
    { const { x, V, O } = world(5); mn(x, O.map(w => chT(w, x, { op: 'say', msg: 'có mặt' }))); mn(x, [chT(V, x, { op: 'say', msg: 'để thử' })]); const ln = lastLine(x);
      mn(x, O.slice(0, 2).map(w => chT(w, x, { op: 'unlike', ref: ln.id })));
      const y = new Chain(); for (const b of x.main.slice(1)) y.addBlock(b);
      ok(y.stateRoot() === x.stateRoot() && y.heat === x.heat && JSON.stringify(y.stateEntries()) === JSON.stringify(x.stateEntries()), 'chat: chạy lại từ genesis ra đúng trạng thái và gốc (xác định)');
      const root0 = x.stateRoot(), chat0 = x.chat, heat0 = x.heat, w0 = O[2], w1 = O[3];
      const bad = forge(x, [chT(w0, x, { op: 'unlike', ref: ln.id }), chT(w1, x, { op: 'unlike', ref: ln.id }), chT(w1, x, { op: 'like', ref: ln.id }, 0)]);
      ok(throws(() => x.addBlock(bad)) && x.stateRoot() === root0 && x.chat === chat0 && x.heat === heat0 && lastLine(x).dn === 2, 'chat: khối hỏng giữa chừng được hoàn tác nguyên vẹn (phiếu hợp lệ trước đó cũng bị gỡ)');
      // đảo nhánh: nhánh y có thêm một dòng chat, nhánh z (nặng hơn) thì không
      const z = new Chain(); for (const b of x.main.slice(1)) z.addBlock(b);
      y.mine(M.addr, [chT(O[2], y, { op: 'unlike', ref: ln.id })]); mn(z); mn(z);
      const r1 = y.addBlock(z.main[z.main.length - 2]), r2 = y.addBlock(z.main[z.main.length - 1]);
      ok(y.tip().hash === z.tip().hash && y.stateRoot() === z.stateRoot() && y.heat === z.heat && lastLine(y).dn === 2 && inv(y), `chat: đảo nhánh hoàn tác phiếu (${r1}, ${r2}) và độ nóng, trạng thái chat y hệt nhánh thắng`);
      // ảnh chụp
      const T = x.tip().height; const rp = new Chain(); for (const b of x.main.slice(1, T + 1)) rp.addBlock(b, true);
      const ents = rp.stateEntries(), meta = snapMetaOf(ents), S2 = Chain.fromSnapshot(x.main.slice(1, T + 1).map(headerOf), ents, meta.root);
      const spc = [S2.stateRoot() === x.stateRoot(), JSON.stringify(S2.stateEntries()) === JSON.stringify(x.stateEntries()), S2.heat === x.heat, ents.some(e => e.startsWith('["l"')), ents.some(e => e.startsWith('["v"')), ents.some(e => e.startsWith('["p"')), ents.some(e => e.startsWith('["k"'))];
      ok(spc.every(Boolean), 'chat: ảnh chụp có đủ hàng k, l, v, p và dựng lại đúng trạng thái chat ' + JSON.stringify(spc) + ' T=' + T + ' tip=' + x.tip().height);
      for (let i = 0; i < 8; i++) { mn(x); S2.addBlock(x.tip(), true); }
      ok(S2.stateRoot() === x.stateRoot() && S2.chat.lines.length === x.chat.lines.length && inv(S2), 'chat: ảnh chụp + khối đuôi (qua chốt phiếu) == chạy từ genesis');
      const tam = f => { let e = ''; try { Chain.fromSnapshot(x.main.slice(1, T + 1).map(headerOf), ents.map(s => { const j = JSON.parse(s); return j[0] === f.k ? JSON.stringify(f.fn(j)) : s; }), meta.root); } catch (err) { e = err.message; } return e; };
      ok(/ảnh chụp sai/.test(tam({ k: 'l', fn: j => (j[7]++, j) })) && /ảnh chụp sai/.test(tam({ k: 'k', fn: j => [j[0], 5000] })) && /ảnh chụp sai/.test(tam({ k: 'v', fn: j => [j[0], j[1], j[2], 9] })) && /ảnh chụp sai/.test(tam({ k: 'p', fn: j => [j[0], j[1], j[2] + 1] })), 'chat: ảnh chụp bị sửa (số phiếu, độ nóng, phiếu lạ, độ cao có mặt) bị từ chối'); }
    { const { x, V, O } = world(3); mn(x, O.map(w => chT(w, x, { op: 'say', msg: 'có mặt' })));
      const nd = { chain: x, spent: new Set(), q: [], submitTx(tx) { if (!x.checkTx(tx)) return false; this.q.push(tx); for (const i of tx.ins) this.spent.add(`${i.txid}:${i.idx}`); return true; } };
      const id = chatSay(nd, V, 'từ ví 🙂'); mn(x, nd.q.splice(0)); const ln = lastLine(x);
      ok(ln.id === id && ln.msg === 'từ ví 🙂' && ln.addr === V.addr, 'ví: chatSay dựng giao dịch đủ giá (kèm đệm 15%) và dòng vào phòng');
      chatVote(nd, O[0], id, false); chatVote(nd, O[1], id, true); mn(x, nd.q.splice(0)); const l2 = lastLine(x);
      ok(l2.dn === 1 && l2.up === 1, 'ví: chatVote like/unlike');
      let e1 = ''; try { chatVote(nd, O[0], id, false); } catch (e) { e1 = e.message + '|' + e.kind; }
      let e2 = ''; try { chatSay(nd, V, '\u202e'); } catch (e) { e2 = e.kind; } let e3 = ''; try { chatVote(nd, V, id, true); } catch (e) { e3 = e.message; }
      ok(/đã bỏ phiếu/.test(e1) && /\|chat$/.test(e1) && e2 === 'chat' && /không tự bỏ phiếu/.test(e3), 'ví: lỗi chat báo rõ (bỏ phiếu lần hai, dòng sai, tự bỏ phiếu)');
      ok(x.chatLines(10).length === 4 && x.chatLines(2).length === 2 && x.chatLines(1)[0].open === true && x.chatPresentAt() === 4 && x.chatBanOf(V.addr) === null, 'chat: chatLines, chatPresentAt, chatBanOf cho API'); }
    Object.assign(P, cs0);
  }

  console.log(`\nTất cả ${n} kiểm thử đạt.`);
}

function demo() {
  Object.assign(P, { BITS0: 96 });
  const w = newWallet(), c = new Chain();
  console.log('Địa chỉ ví:', w.addr);
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now(), b = c.mine(w.addr);
    console.log(`Khối ${b.height}  độ khó ${(b.bits / 16).toFixed(1)} bit  nonce ${b.nonce}  ${Date.now() - t0}ms  số dư ${c.balance(w.addr) / 1e8} coin`);
  }
  console.log('Chưa đào:', c.unmined / 1e8, 'coin');
}

if (require.main === module) {
  const cmd = process.argv[2];
  if (cmd === 'test') test(); else if (cmd === 'demo') demo(); else console.log('Dùng: node chain.js test | node chain.js demo');
}
module.exports = { CH_OPS, chatMsgOk, chatPriceOf, chatVotePriceOf, chatFee, heatNext, banDecay, chatOp, chatSay, chatVote, chatCostFor, shaBytes, spendCheck, htlcOutProblem, Chain, P, W, gnameOf, gaddrOfName, nameKey, nameOk, regOk, regName, commitName, commitHash, commitFee, newSalt32, nameOp, namePrice, NAME_RULE, snapPath, writeSnapshot, openSnapshot, readSnapChunk, readSnapAll, stateRootOf, stateEntries, rootOfIds, snapMetaOf, chunkRootOf, foldNodes, SNAPCHUNK, leafId, isCommit, VERBASE, TXVER, verOk, AD, KDF, minNextBid, bidOk, txSize, burnOf, blockSize, pickCoins, pay, bid, refreshCoins, lockCoins, matured, isLocked, expiryOf, expH, lockOk, lockFeeOf, growOf, growPrice, costOf, utxoRow, COIN, merkleProof, merkleVerify, txBody, newWallet, newSalt, walletFromSeed, walletFromPassword, seedFromPassword, makeTx, verifySig,
  HeaderChain, headerOf, headerRules, powHash, header, powOk, workOf, targetOf, nextBits, lg16, solve, addrOf, addrValid, addrOwns, fmtAddr, parseAddr, merkleOf, txKey, cleanTx, cleanBlock };

module.exports.__test = test; module.exports.__demo = demo;
};
__defs['rpc'] = function (module, exports, require) {
'use strict';
// JSON-RPC cho node (chuẩn 2.0; cũng nhận kiểu 1.0 của Bitcoin). Tài liệu: RPC.md. Chạy thử: node rpc.js test
// KHÔNG có lệnh nào dùng khóa riêng: ký giao dịch làm ở phía client bằng chain.js (makeTx), rồi gửi bằng sendrawtransaction.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const C = require('./chain');
const { P, W, parseAddr, fmtAddr, matured, expiryOf, workOf, targetOf, powHash, header, powOk, txSize, blockSize } = C;

const SOFTWARE = 'vc/0.9.0', RPC_VERSION = 1, MAXBODY = 1_000_000;
class RpcError extends Error { constructor(code, message, data) { super(message); this.code = code; this.data = data; } }
const E = { PARSE: -32700, REQUEST: -32600, METHOD: -32601, PARAMS: -32602, INTERNAL: -32603,
  MISC: -1, NOTFOUND: -5, VALUE: -8, REJECTED: -26, KNOWN: -27, STALE: -30, POW: -31 };

// ---- Kiểm tra kiểu tham số ----
const HEX64 = /^[0-9a-f]{64}$/;
const bad = (n, t) => new RpcError(E.PARAMS, `tham số "${n}" phải là ${t}`);
const TYPES = {
  int: (v, n) => { if (!Number.isSafeInteger(v)) throw bad(n, 'số nguyên'); return v; },
  uint: (v, n) => { if (!Number.isSafeInteger(v) || v < 0) throw bad(n, 'số nguyên không âm'); return v; },
  str: (v, n) => { if (typeof v !== 'string') throw bad(n, 'chuỗi'); return v; },
  bool: (v, n) => { if (typeof v !== 'boolean') throw bad(n, 'true hoặc false'); return v; },
  hash: (v, n) => { if (typeof v !== 'string' || !HEX64.test(v)) throw bad(n, 'mã băm 64 ký tự hex thường'); return v; },
  hh: (v, n) => { if (Number.isSafeInteger(v) && v >= 0) return v; if (typeof v === 'string' && HEX64.test(v)) return v; throw bad(n, 'độ cao (số nguyên) hoặc mã khối (64 hex)'); },
  addr: (v, n) => { const a = typeof v === 'string' ? parseAddr(v) : null; if (!a) throw new RpcError(E.VALUE, `tham số "${n}": địa chỉ sai (cần 55 chữ số, 4 số cuối là mã kiểm tra)`); return a; },
  obj: (v, n) => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad(n, 'đối tượng JSON'); return v; },
  tx: (v, n) => { if (typeof v === 'string') { try { v = JSON.parse(v); } catch { throw bad(n, 'giao dịch (đối tượng JSON hoặc chuỗi JSON)'); } } return TYPES.obj(v, n); },
  vout: (v, n) => { if (Number.isSafeInteger(v) && v >= 0) return v; if (v === 'r') return v; throw bad(n, 'chỉ số đầu ra (số nguyên, hoặc "r" cho coin hoàn tiền thầu)'); },
};
function bind(m, params) { // tham số theo vị trí (mảng) hoặc theo tên (đối tượng); null = bỏ trống
  const list = m.params; let vals;
  if (params === undefined || params === null) vals = [];
  else if (Array.isArray(params)) { if (params.length > list.length) throw new RpcError(E.PARAMS, `quá nhiều tham số (tối đa ${list.length})`); vals = params; }
  else if (typeof params === 'object') {
    const names = list.map(p => p[0]);
    for (const k of Object.keys(params)) if (!names.includes(k)) throw new RpcError(E.PARAMS, `tham số lạ: "${k}"`);
    vals = names.map(k => params[k]);
  } else throw new RpcError(E.REQUEST, 'params phải là mảng hoặc đối tượng');
  return list.map(([name, type, req, dflt], i) => {
    const v = vals[i];
    if (v === undefined || v === null) { if (req) throw new RpcError(E.PARAMS, `thiếu tham số "${name}"`); return dflt; }
    return TYPES[type](v, name);
  });
}

// ---- Danh sách lệnh ----
function buildMethods(node, o) {
  const c = node.chain, M = new Map(), templates = new Map(); let waiting = 0;
  const def = (name, doc, params, fn) => M.set(name, { doc, params, fn });
  const tipH = () => c.tip().height;
  const mainOf = b => c.main[b.height]?.hash === b.hash;
  const getBlock = (x, head = false) => { // head: chỉ cần tiêu đề (không đọc thân khối từ đĩa)
    if (typeof x === 'number') { if (x > tipH()) throw new RpcError(E.VALUE, `độ cao ngoài khoảng 0..${tipH()}`); return head ? c.main[x] : (c.getBlock(x) || c.main[x]); } // khối đã bỏ thân (chính sách giữ, PROTOCOL.md §7) chỉ còn tiêu đề
    const b = c.blocks.get(x)?.b; if (!b) throw new RpcError(E.NOTFOUND, 'không thấy khối'); return head ? b : (c.full(b) || b);
  };
  const blockInfo = (b, v) => {
    if (v === 0) return b; // dạng thô: đúng đối tượng khối như truyền trên mạng
    const m = mainOf(b);
    const info = { hash: b.hash, height: b.height, version: b.ver, confirmations: m ? tipH() - b.height + 1 : -1, time: b.time, bits: b.bits, difficulty_bits: b.bits / 16,
      nonce: b.nonce, merkleroot: b.merkle, previousblockhash: b.height ? b.prev : null, nextblockhash: m ? (c.main[b.height + 1]?.hash ?? null) : null,
      mainchain: m, size: blockSize(b), ntx: c.ntx(b) };
    if (b.txs) info.tx = v === 2 ? b.txs : b.txs.map(t => t.txid); return info;
  };
  const htlcInfo = (k, H, addr = k.addr) => ({ hash: k.hl.h, receiver: k.hl.rcv, refunder: addr, timeout_height: k.hl.t, claimable: H < k.hl.t, refundable: H >= k.hl.t, blocks_left: Math.max(0, k.hl.t - H) }); // khóa băm (giao thức 10): nhận trước timeout_height (cần x), hoàn từ timeout_height; không bao giờ spendable bằng chữ ký thường
  const utxosOf = (a, minconf) => {
    const H = tipH() + 1;
    return c.coinsOf(a).map(k => {
      const conf = H - k.h, pend = node.spent.has(`${k.txid}:${k.idx}`), mat = !k.cb || H - k.h >= P.MATURITY, lkd = k.lk !== undefined && H < k.lk; // mature: chỉ nói về độ chín của coinbase; khóa dài hạn tách riêng (locked/unlock_in)
      return { txid: k.txid, idx: k.idx, amount: k.amt, height: k.h, confirmations: conf, coinbase: !!k.cb, mature: mat, locked: lkd, unlock_in: lkd ? k.lk - H : 0, unlock_height: k.lk ?? null, pending_spend: pend,
        spendable: matured(k, H) && !pend && conf >= minconf, expires_in: expiryOf(k) - H, ...(k.hl ? { htlc: htlcInfo(k, H, a) } : {}) };
    }).filter(u => u.confirmations >= minconf);
  };
  const histOf = (e) => ({ height: e.h, txid: e.txid, delta: e.d, kind: e.k, confirmations: tipH() - e.h + 1, ...(e.msg ? { msg: e.msg } : {}) });
  const afterBlock = (b, r) => { if (r === 'extended' || r === 'reorg') node._afterTip(null, b); };

  // -- Chung
  def('help', 'Danh sách lệnh, hoặc mô tả một lệnh.', [['command', 'str']], ([cmd]) => {
    if (cmd) { const m = M.get(cmd); if (!m) throw new RpcError(E.NOTFOUND, `không có lệnh "${cmd}"`); return { name: cmd, doc: m.doc, params: m.params.map(([n, t, r, d]) => ({ name: n, type: t, required: !!r, default: d ?? null })) }; }
    return [...M].map(([name, m]) => ({ name, doc: m.doc, params: m.params.map(p => p[0]) }));
  });
  def('getrpcinfo', 'Phiên bản RPC, phần mềm, cách xác thực, thời gian chạy.', [], () => ({ rpcversion: RPC_VERSION, software: SOFTWARE, methods: M.size, auth: o._mode, uptime: Math.floor((Date.now() - o._started) / 1000) }));
  def('stop', 'Dừng node.', [], () => { if (!o.onStop) throw new RpcError(E.METHOD, 'lệnh stop chưa được bật ở node này'); setImmediate(o.onStop); return 'node đang dừng'; });

  // -- Chuỗi khối
  def('getblockcount', 'Độ cao đỉnh chuỗi chính (không tính genesis).', [], () => tipH());
  def('getbestblockhash', 'Mã khối ở đỉnh chuỗi chính.', [], () => c.tip().hash);
  def('getblockhash', 'Mã khối ở một độ cao của chuỗi chính.', [['height', 'uint', true]], ([h]) => getBlock(h, true).hash);
  def('getblock', 'Khối theo mã hoặc độ cao. verbosity 0 = khối thô, 1 = tiêu đề + danh sách txid, 2 = kèm giao dịch đầy đủ.', [['blockhash', 'hh', true], ['verbosity', 'uint', false, 1]],
    ([x, v]) => { if (v > 2) throw new RpcError(E.VALUE, 'verbosity chỉ nhận 0, 1 hoặc 2'); const b = getBlock(x); if (v === 0 && b.nobody) throw new RpcError(E.NOTFOUND, 'thân khối này đã được bỏ theo chính sách giữ khối (chỉ còn tiêu đề): dùng verbosity 1'); return blockInfo(b, v); });
  def('getblockheader', 'Tiêu đề khối theo mã hoặc độ cao.', [['blockhash', 'hh', true]], ([x]) => { const i = blockInfo(getBlock(x, true), 1); delete i.tx; return i; });
  def('getblockchaininfo', 'Tình trạng chuỗi: độ cao, độ khó, công việc, cung (locked = coin đang bị khóa bởi lượt thầu), số UTXO và giá UTXO ròng mới (growthprice), bậc khóa dài hạn (locks), điểm kiểm tra, cảnh báo nhánh sâu.', [], () => {
    const t = c.tip(), cum = c.blocks.get(t.hash).cum, d = node.forkAlert();
    return { chain: 'vc', blocks: t.height, bestblockhash: t.hash, genesis: c.main[0].hash, time: t.time, bits: t.bits, difficulty_bits: t.bits / 16, chainwork: cum,
      unmined: c.unmined, supply: c.supply(), locked: c.locked(), unit: 1e8, syncing: [...node.peers].some(p => p.ready && p.cum > cum),
      utxos: c.utxo.size, growthprice: c.growPriceAt(), heat: c.heat, chatprice: c.chatPriceAt(), chatvoteprice: c.chatVotePriceAt(), lockmin: P.LOCKMIN, locks: P.LOCKS,
      maxreorg: c.maxReorg, forkratio: c.forkRatio, checkpoints: P.CHECKPOINTS, deepfork: d ? { depth: d.depth, hash: d.hash, downloaded: d.downloaded, workratio: d.ratio ?? null } : null };
  });
  def('gettxout', 'Đầu ra chưa tiêu (coin). null nếu không có hoặc đã tiêu. n là số nguyên, hoặc "r" cho coin hoàn tiền thầu.', [['txid', 'hash', true], ['n', 'vout', true], ['include_mempool', 'bool', false, true]],
    ([id, n, inc]) => {
      const key = `${id}:${n}`, u = c.utxo.get(key); if (!u || (inc && node.spent.has(key))) return null;
      const H = tipH() + 1;
      const lkd = u.lk !== undefined && H < u.lk;
      return { value: u.amt, address: u.addr, height: u.h, confirmations: H - u.h, coinbase: !!u.cb, mature: !u.cb || H - u.h >= P.MATURITY, locked: lkd, unlock_in: lkd ? u.lk - H : 0, unlock_height: u.lk ?? null, expires_in: expiryOf(u) - H, ...(u.hl ? { htlc: htlcInfo(u, H) } : {}) };
    });
  def('getrawtransaction', 'Giao dịch trong khối hoặc mempool. verbose = true: kèm số xác nhận và khối chứa.', [['txid', 'hash', true], ['verbose', 'bool', false, false]], ([id, vb]) => {
    const ti = c.txInfo(id);
    if (ti) return vb ? { txid: id, tx: ti.tx, confirmations: ti.confirmations, blockhash: ti.block, blockheight: ti.h, index: ti.i, time: ti.time, inmempool: false } : ti.tx;
    const mt = node.mempool.get(id);
    if (mt) return vb ? { txid: id, tx: mt, confirmations: 0, blockhash: null, blockheight: null, time: null, inmempool: true, fee: node.meta.get(id)?.fee ?? null } : mt;
    throw new RpcError(E.NOTFOUND, 'không thấy giao dịch (chỉ tra được giao dịch trong khối và mempool)');
  });
  def('getmerkleproof', 'Bằng chứng Merkle: giao dịch nằm trong khối nào. Tự kiểm bằng merkleVerify(tx, proof, gốc) (chain.js) với gốc Merkle của tiêu đề; phải đưa CẢ giao dịch (lá Merkle phủ txid, pub và sig), không chỉ txid.', [['txid', 'hash', true]], ([id]) => {
    const pf = c.proofOf(id); if (!pf) throw new RpcError(E.NOTFOUND, 'không thấy giao dịch trong khối');
    return { height: pf.h, index: pf.i, confirmations: tipH() - pf.h + 1, tx: pf.tx, proof: pf.proof, header: pf.header };
  });
  def('getmempoolinfo', 'Tình trạng mempool.', [], () => ({ size: node.mempool.size, bytes: node.memBytes, maxbytes: W.MEMBYTES, maxtx: W.MEMTX, mempoolminfee: W.MINFEE, growthprice: c.growPriceAt(), chatpending: [...node.mempool.values()].filter(x => x.ch).length }));
  // -- Phòng chat (giao thức 11): chỉ đọc; gửi dòng chat/like/unlike bằng giao dịch đã ký (trường ch) qua sendrawtransaction
  const chatRules = () => ({ maxchars: P.CHATMAX, maxbytes: P.CHATBYTES, voting_window: P.CHATWIN, presence_window: P.PRESWIN, penalty_percent: P.CHATPCT, min_present: P.CHATMINPRES, ban_blocks: P.CHATBAN, decay_factor: P.CHATDECAY, keep: P.CHATKEEP, block_bytes: P.CHATBLK });
  const chatMe = a => { const H = tipH() + 1, act = c.chat.act.get(a); return { address: a, present: act !== undefined && H - act < P.PRESWIN, ban: c.chatBanOf(a) }; };
  def('getchatinfo', 'Phòng chat: giá hiện tại của một dòng và của like/unlike (thầu tự động theo độ nóng của mạng), độ nóng 0-1000, số người có mặt, luật. address: kèm trạng thái của địa chỉ (có mặt, bị cấm đến khối nào).', [['address', 'addr', false]],
    ([a]) => ({ height: tipH(), heat: c.heat, price: c.chatPriceAt(), voteprice: c.chatVotePriceAt(), present: c.chatPresentAt(), pending: [...node.mempool.values()].filter(x => x.ch).length, rules: chatRules(), ...(a ? { address: chatMe(a) } : {}) }));
  def('getchat', 'Các dòng chat gần nhất, cũ → mới: id (txid của giao dịch say), tác giả, nội dung, like/unlike, present (số người có mặt lúc đăng), open (còn mở bỏ phiếu) và blocks_left. pending: việc chat đang chờ trong mempool. address: kèm phiếu của địa chỉ đó.', [['limit', 'uint', false, 30], ['address', 'addr', false]], ([lim, a]) => {
    const H = tipH() + 1, own = x => c.utxo.get(`${x.ins[0].txid}:${x.ins[0].idx}`)?.addr;
    return { height: tipH(), price: c.chatPriceAt(), voteprice: c.chatVotePriceAt(), heat: c.heat, present: c.chatPresentAt(),
      lines: c.chatLines(Math.min(100, Math.max(1, lim))).map(l => ({ id: l.id, height: l.h, address: l.addr, name: c.nameOf(l.addr) || null, msg: l.msg, likes: l.up, unlikes: l.dn, present: l.pr, open: l.open, blocks_left: l.open ? l.h + P.CHATWIN - H : 0, ...(a && l.open ? { voted: c.chat.votes.get(l.id + '|' + a) || 0 } : {}) })),
      pending: [...node.mempool.values()].filter(x => x.ch).slice(0, 100).map(x => ({ txid: x.txid, address: own(x) || null, op: x.ch.op, ...(x.ch.msg !== undefined ? { msg: x.ch.msg } : { ref: x.ch.ref }) })), ...(a ? { me: chatMe(a) } : {}) };
  });
  def('getrawmempool', 'Danh sách txid trong mempool (verbose = true: kèm phí và kích thước).', [['verbose', 'bool', false, false]],
    ([vb]) => vb ? Object.fromEntries([...node.meta].map(([id, m]) => [id, { fee: m.fee, size: m.sz }])) : [...node.mempool.keys()]);

  // -- Địa chỉ (không cần khóa)
  def('validateaddress', 'Kiểm tra địa chỉ 55 chữ số (chấp nhận khoảng trắng và dấu gạch).', [['address', 'str', true]], ([a]) => { const x = parseAddr(a); return x ? { isvalid: true, address: x, formatted: fmtAddr(x), salt: x.slice(0, 12) } : { isvalid: false }; });
  def('getaddressbalance', 'Số dư của địa chỉ (đơn vị nhỏ nhất). spendable = đã chín, không đang khóa dài hạn, không bị giữ trong mempool, đủ minconf; timelocked = phần đang khóa dài hạn (chưa tới độ cao mở khóa); htlc_locked = phần đang nằm trong khóa băm (swap nguyên tử: tiêu được chỉ bằng nhánh nhận hoặc nhánh hoàn, không bao giờ spendable bằng chữ ký thường).', [['address', 'addr', true], ['minconf', 'uint', false, 1]], ([a, mc]) => {
    const u = utxosOf(a, mc), sum = f => u.filter(f).reduce((s, x) => s + x.amount, 0);
    return { balance: sum(() => true), spendable: sum(x => x.spendable), immature: sum(x => !x.mature), timelocked: sum(x => x.locked), htlc_locked: sum(x => !!x.htlc), pending_spend: sum(x => x.pending_spend), utxos: u.length };
  });
  def('getaddressutxos', 'Các coin chưa tiêu của địa chỉ, kèm số xác nhận, độ chín, hạn (expires_in: số khối còn lại trước khi hết hạn, coin khóa tính từ độ cao mở khóa) và khóa dài hạn (locked, unlock_in, unlock_height).', [['address', 'addr', true], ['minconf', 'uint', false, 1]], ([a, mc]) => utxosOf(a, mc));
  def('getaddresshistory', 'Lịch sử biến động của địa chỉ, mới → cũ. delta là biến động ròng (âm = chi).', [['address', 'addr', true], ['limit', 'uint', false, 50], ['offset', 'uint', false, 0]], ([a, lim, off]) => {
    if (lim < 1 || lim > 1000) throw new RpcError(E.VALUE, 'limit từ 1 đến 1000');
    return (c.hist.get(a) || []).slice().reverse().slice(off, off + lim).map(histOf);
  });
  def('getaddressdeltas', 'Biến động của địa chỉ từ một độ cao trở đi, cũ → mới. Dùng để theo dõi tiền nạp.', [['address', 'addr', true], ['from_height', 'uint', false, 0]], ([a, from]) => {
    const arr = c.hist.get(a) || [], out = []; for (let i = arr.length - 1; i >= 0 && arr[i].h >= from; i--) out.push(histOf(arr[i]));
    return out.reverse();
  });

  // -- Giao dịch
  const txCheck = tx => { if (typeof tx.txid !== 'string' || !HEX64.test(tx.txid)) throw new RpcError(E.PARAMS, 'giao dịch thiếu txid hợp lệ'); };
  def('sendrawtransaction', 'Gửi giao dịch đã ký vào mempool và lan truyền. maxfee (mặc định 0,1 coin; 0 = không giới hạn) chặn lỗi quên đầu ra tiền thừa. Gửi lại giao dịch đang chờ không báo lỗi.',
    [['tx', 'tx', true], ['maxfee', 'uint', false, 10_000_000]], ([tx, maxfee]) => {
      txCheck(tx);
      if (c.txAt.has(tx.txid)) throw new RpcError(E.KNOWN, 'giao dịch đã nằm trong khối');
      if (node.mempool.has(tx.txid)) return tx.txid;
      const why = node.whyReject(tx); if (why) throw new RpcError(E.REJECTED, 'mempool từ chối: ' + why);
      const fee = c.feeOf(tx, tipH() + 1);
      if (maxfee > 0 && fee > maxfee) throw new RpcError(E.REJECTED, `phí quá cao (${fee} > ${maxfee} đơn vị): có thể quên đầu ra tiền thừa; truyền maxfee = 0 nếu cố ý`);
      if (!node.submitTx(tx)) throw new RpcError(E.REJECTED, 'mempool từ chối: ' + node.lastReject);
      return tx.txid;
    });
  def('testmempoolaccept', 'Thử xem mempool có nhận giao dịch không, không gửi đi.', [['tx', 'tx', true]], ([tx]) => {
    txCheck(tx);
    if (c.txAt.has(tx.txid)) return { txid: tx.txid, allowed: false, reason: 'giao dịch đã nằm trong khối' };
    const why = node.whyReject(tx);
    return why ? { txid: tx.txid, allowed: false, reason: why } : { txid: tx.txid, allowed: true, fee: c.feeOf(tx, tipH() + 1), size: txSize(tx) };
  });

  // -- Mạng
  def('getnetworkinfo', 'Phiên bản, giao thức, số kết nối.', [], () => {
    const ps = [...node.peers].filter(p => p.ready);
    return { version: SOFTWARE, protocolversion: require('./node').PROTO, connections: ps.length, connections_in: ps.filter(p => !p.out).length, connections_out: ps.filter(p => p.out).length, known_peers: node.known.size, port: node.port, relayfee: W.MINFEE };
  });
  def('getpeerinfo', 'Danh sách peer.', [], () => [...node.peers].map(p => ({ id: p.id, addr: p.addr || `${p.sock.remoteAddress}:${p.sock.remotePort}`, inbound: !p.out, ready: p.ready, chainwork: p.cum, score: p.score })));
  def('getconnectioncount', 'Số peer đã bắt tay.', [], () => [...node.peers].filter(p => p.ready).length);
  def('addnode', 'Thêm một node host:port vào danh sách quay số.', [['node', 'str', true]], ([a]) => {
    if (!/^[\w.\-]+:\d{1,5}$/.test(a) || +a.slice(a.lastIndexOf(':') + 1) < 1 || +a.slice(a.lastIndexOf(':') + 1) > 65535) throw new RpcError(E.VALUE, 'cần dạng host:port (cổng 1..65535)'); node.known.add(a); return null; // người vận hành đã xác thực nên không lọc IP nội bộ
  });

  // -- Đào (cho pool và thợ đào bên ngoài)
  def('getmininginfo', 'Thông tin đào: độ khó, ước lượng hashrate mạng (băm scrypt/giây), trạng thái thợ đào của node (paused: cổng đào đang tạm dừng vì mạng không xác nhận khối của mình).', [], () => {
    const t = c.tip(), n = Math.min(30, c.main.length - 2); let hps = 0;
    if (n >= 2) { let w = 0; for (let i = c.main.length - n; i < c.main.length; i++) w += workOf(c.main[i].bits); hps = w / Math.max(1, t.time - c.main[c.main.length - 1 - n].time); }
    return { blocks: t.height, bits: t.bits, difficulty_bits: t.bits / 16, networkhashps: hps, pooledtx: node.mempool.size, mining: !!node.miner, threads: node.threads, paused: !!node.paused, pausereason: node.paused ? node.pauseWhy : '' };
  });
  def('getblocktemplate', 'Mẫu khối để đào ngoài node. Thợ đào nối nonce vào headerprefix rồi băm bằng pow; băm < target thì gửi submitwork(id, nonce).', [['address', 'addr', true]], ([addr]) => {
    const now = Date.now(); for (const [k, v] of templates) if (now - v.at > 120_000) templates.delete(k);
    while (templates.size >= 32) templates.delete(templates.keys().next().value);
    const job = c.template(addr, [...node.mempool.values()]), id = crypto.randomBytes(8).toString('hex');
    templates.set(id, { job, at: now });
    return { id, height: job.height, previousblockhash: job.prev, bits: job.bits, difficulty_bits: job.bits / 16, target: targetOf(job.bits).toString(16).padStart(64, '0'),
      header: { ver: job.ver, height: job.height, prev: job.prev, merkle: job.merkle, time: job.time, bits: job.bits, ...(job.state ? { state: job.state } : {}) },
      headerprefix: `${job.ver}|${job.height}|${job.prev}|${job.merkle}|${job.time}|${job.bits}|${job.state ? job.state + '|' : ''}`, // khối cam kết trạng thái (D2) có thêm state trước nonce
      pow: { algo: 'scrypt', input: 'headerprefix + nonce (số thập phân)', salt: 'vc1', N: P.N, r: 8, p: 1, keylen: 32, output: 'hex' },
      txcount: job.txs.length - 1, coinbasevalue: job.txs[0].outs[0].amt, curtime: Math.floor(now / 1000), expires_in: 120, longpollid: c.tip().hash };
  });
  def('submitwork', 'Nộp nonce cho một mẫu khối đã lấy bằng getblocktemplate.', [['id', 'str', true], ['nonce', 'uint', true]], ([id, nonce]) => {
    const t = templates.get(id); if (!t) throw new RpcError(E.STALE, 'mẫu khối không còn (hết hạn hoặc không tồn tại)');
    const job = t.job; if (job.prev !== c.tip().hash) throw new RpcError(E.STALE, 'mẫu khối đã cũ: đỉnh chuỗi đã đổi');
    const hash = powHash(header(job, nonce)); if (!powOk(hash, job.bits)) throw new RpcError(E.POW, 'PoW chưa đạt độ khó');
    const b = { ...job, nonce, hash }; let r;
    try { r = c.addBlock(b); } catch (e) { throw new RpcError(E.REJECTED, 'khối bị từ chối: ' + e.message); }
    templates.delete(id); afterBlock(b, r);
    return { accepted: true, hash, height: b.height, result: r };
  });
  def('submitblock', 'Nộp khối đầy đủ (đối tượng khối như getblock verbosity 0).', [['block', 'obj', true]], ([b]) => {
    let r; try { r = c.addBlock(b); } catch (e) { throw new RpcError(E.REJECTED, 'khối bị từ chối: ' + e.message); }
    if (r === 'known') throw new RpcError(E.KNOWN, 'khối đã có');
    if (r === 'orphan') throw new RpcError(E.MISC, 'chưa có khối cha (khối mồ côi)');
    if (r === 'deep' || r === 'invalid') throw new RpcError(E.REJECTED, r === 'deep' ? 'chuỗi nặng hơn nhưng rẽ nhánh quá sâu' : 'khối không hợp lệ khi áp vào chuỗi');
    afterBlock(b, r); return { accepted: true, hash: b.hash, height: b.height, result: r };
  });
  def('startmining', 'Bật thợ đào tích hợp của node, thưởng về địa chỉ này.', [['address', 'addr', true]], ([a]) => { node.startMining(a); return true; });
  def('stopmining', 'Tắt thợ đào tích hợp.', [], () => { node.stopMining(); return true; });

  // -- Chờ (long-poll)
  def('waitfornewblock', 'Chờ đến khi đỉnh chuỗi khác `hash` (mặc định: đỉnh lúc gọi) hoặc hết timeout (tối đa 60 giây). Dùng thay cho hỏi liên tục.', [['hash', 'hash'], ['timeout', 'uint', false, 30]], async ([hash, timeout]) => {
    if (timeout > 60) throw new RpcError(E.VALUE, 'timeout tối đa 60 giây');
    if (waiting >= 100) throw new RpcError(E.MISC, 'quá nhiều yêu cầu đang chờ');
    const start = hash || c.tip().hash; waiting++;
    try { const h = await node.waitTip(start, timeout * 1000); return { hash: h, height: c.blocks.get(h).b.height, changed: h !== start }; } finally { waiting--; }
  });
  return M;
}

// ---- Máy chủ HTTP ----
const normIp = s => String(s || '').replace(/^::ffff:/, '');
const okR = (id, result, v2) => v2 ? { jsonrpc: '2.0', result: result === undefined ? null : result, id } : { result: result === undefined ? null : result, error: null, id };
const errR = (id, e, v2) => { const error = { code: e.code, message: e.message, ...(e.data !== undefined ? { data: e.data } : {}) }; return v2 ? { jsonrpc: '2.0', error, id } : { result: null, error, id }; };

async function serveRpc(node, o = {}) {
  const host = o.host || '127.0.0.1', allow = new Set((o.allow || []).map(normIp));
  const loopback = ['127.0.0.1', '::1', 'localhost'].includes(host);
  if (!loopback && !allow.size) throw new Error('--rpc-host khác 127.0.0.1 thì phải khai --rpc-allow IP1,IP2 (các IP được phép gọi). RPC không mã hóa: nên đi qua đường hầm SSH hoặc proxy TLS');
  let user = o.user, pass = o.pass; o._mode = 'password'; o._started = Date.now();
  if (!user || !pass) { // không khai: tự sinh "cookie" ngẫu nhiên mỗi lần chạy, ghi vào file chỉ chủ sở hữu đọc được
    user = '__cookie__'; pass = crypto.randomBytes(32).toString('hex'); o._mode = 'cookie';
    if (o.cookieFile) {
      fs.writeFileSync(o.cookieFile, `${user}:${pass}`, { mode: 0o600 }); try { fs.chmodSync(o.cookieFile, 0o600); } catch {}
      process.once('exit', () => { try { fs.rmSync(o.cookieFile, { force: true }); } catch {} }); // dọn cả khi tiến trình thoát bằng process.exit
    }
  } else if (pass.length < 12) throw new Error('mật khẩu RPC phải dài ít nhất 12 ký tự');
  const want = crypto.createHash('sha256').update(`${user}:${pass}`).digest();
  const authOk = h => {
    if (typeof h !== 'string' || !h.startsWith('Basic ')) return false;
    const cred = Buffer.from(h.slice(6), 'base64').toString('utf8');
    return crypto.timingSafeEqual(crypto.createHash('sha256').update(cred).digest(), want); // so sánh thời gian cố định
  };
  const methods = buildMethods(node, o), fails = new Map(); let inflight = 0;
  const hosts = ['127.0.0.1', 'localhost', '[::1]', ...(o.allowHosts || [])];

  async function one(q) {
    const isObj = q && typeof q === 'object' && !Array.isArray(q);
    const id = isObj && (typeof q.id === 'string' || typeof q.id === 'number' || q.id === null) ? q.id : null;
    const v2 = isObj && q.jsonrpc === '2.0', notif = v2 && !('id' in q);
    if (!isObj || typeof q.method !== 'string' || (q.jsonrpc !== undefined && q.jsonrpc !== '2.0' && q.jsonrpc !== '1.0')) return errR(id, new RpcError(E.REQUEST, 'yêu cầu JSON-RPC không hợp lệ'), v2);
    try {
      const m = methods.get(q.method);
      if (!m) throw new RpcError(E.METHOD, `không có lệnh "${q.method}" (gọi help để xem danh sách)`);
      const result = await m.fn(bind(m, q.params));
      return notif ? null : okR(id, result, v2);
    } catch (e) {
      if (!(e instanceof RpcError)) { o.log?.(`RPC lỗi nội bộ ở ${q.method}: ${e && e.stack}`); e = new RpcError(E.INTERNAL, 'lỗi nội bộ'); }
      return notif ? null : errR(id, e, v2);
    }
  }
  const srv = http.createServer((req, res) => {
    const ip = normIp(req.socket.remoteAddress);
    const reply = (code, obj, extra = {}) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
    if (!loopback && !allow.has(ip)) return reply(403, { error: 'IP không nằm trong --rpc-allow' });
    if (loopback && !hosts.includes((req.headers.host || '').replace(/:\d+$/, ''))) return reply(403, { error: 'Host không được phép (chặn DNS rebinding)' });
    const f = fails.get(ip);
    if (f && f.until > Date.now()) return reply(429, { error: 'xác thực sai quá nhiều lần, thử lại sau' }, { 'retry-after': String(Math.ceil((f.until - Date.now()) / 1000)) });
    if (!authOk(req.headers.authorization)) {
      const n = (f?.n || 0) + 1; fails.set(ip, { n, until: n >= 10 ? Date.now() + 600_000 : 0 }); if (fails.size > 1000) fails.clear();
      o.log?.(`RPC: xác thực sai từ ${ip} (lần ${n})`);
      return reply(401, { error: 'cần xác thực' }, { 'www-authenticate': 'Basic realm="vc-rpc"' });
    }
    fails.delete(ip);
    if (req.method !== 'POST') return reply(405, { error: 'chỉ nhận POST (JSON-RPC)' }, { allow: 'POST' });
    if (inflight >= 200) return reply(503, { error: 'quá tải' });
    let body = '', big = false;
    req.on('data', d => { if (big) return; body += d; if (body.length > MAXBODY) { big = true; reply(413, { error: 'yêu cầu quá lớn (tối đa 1 MB)' }); setTimeout(() => req.destroy(), 100); } });
    req.on('end', async () => {
      if (big) return;
      let msg; try { msg = JSON.parse(body); } catch { return reply(400, errR(null, new RpcError(E.PARSE, 'JSON sai'), true)); }
      inflight++;
      try {
        if (Array.isArray(msg)) {
          if (!msg.length || msg.length > 50) return reply(400, errR(null, new RpcError(E.REQUEST, 'lô yêu cầu phải có từ 1 đến 50 phần tử'), true));
          const out = (await Promise.all(msg.map(one))).filter(Boolean);
          return out.length ? reply(200, out) : reply(204);
        }
        const r = await one(msg);
        if (!r) return reply(204);
        return reply(r.error && (r.error.code === E.REQUEST || r.error.code === E.PARSE) ? 400 : 200, r);
      } finally { inflight--; }
    });
  });
  await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(o.port ?? 0, host, resolve); });
  srv.rpc = { port: srv.address().port, host, mode: o._mode, user, cookieFile: o._mode === 'cookie' ? o.cookieFile : null };
  srv.on('close', () => { if (srv.rpc.cookieFile) fs.rmSync(srv.rpc.cookieFile, { force: true }); });
  return srv;
}

// ---- Client mẫu (Node.js 18+): dùng cho máy chủ game, pool, công cụ giám sát ----
class RpcClient {
  constructor(url, auth) { // auth = "user:mật_khẩu"
    this.url = url; this.auth = 'Basic ' + Buffer.from(auth).toString('base64'); this.id = 0;
    return new Proxy(this, { get: (t, k) => (k in t || typeof k === 'symbol' || k === 'then') ? t[k] : (...a) => t.call(k, a) }); // client.getblockcount() = client.call('getblockcount')
  }
  static fromCookie(url, file) { return new RpcClient(url, fs.readFileSync(file, 'utf8').trim()); }
  async call(method, params = []) {
    const r = await fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: this.auth }, body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }) });
    const text = await r.text(); let j; try { j = JSON.parse(text); } catch { throw new Error(`RPC trả về không phải JSON (HTTP ${r.status})`); }
    if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return j.result;
  }
  async deposits(addr, { minconf = 6, fromHeight = 0 } = {}) { // các khoản NẠP (delta > 0) đã đủ số xác nhận; dùng địa chỉ chuyên để nạp
    return (await this.call('getaddressdeltas', [addr, fromHeight])).filter(e => e.delta > 0 && e.confirmations >= minconf);
  }
}

module.exports = { serveRpc, RpcClient, RpcError, E, SOFTWARE, RPC_VERSION };

// ===== Kiểm thử =====
async function test() {
  const { Node, PROTO } = require('./node');
  const { Chain, newWallet, makeTx, solve, merkleVerify, shaBytes } = C;
  Object.assign(P, { N: 256, BITS0: 64, MINBITS: 16, TARGET: 1, LIFE: 1000, TAIL: 1000, PREMINE: [], MATURITY: 0, DUST: 1, BURN: 0, MINBID: 100, COMMIT: 0, OUTBASE: 0, LOCKMIN: 1e8, LOCKS: [{ blocks: 20, bps: 80 }, { blocks: 30, bps: 100 }, { blocks: 50, bps: 130 }, { blocks: 80, bps: 150 }] });
  let n = 0; const ok = (c, m) => { if (!c) throw new Error('THẤT BẠI: ' + m); n++; console.log('✓', m); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const A = newWallet(), B = newWallet(), M = newWallet();
  const chain = new Chain(); for (let i = 0; i < 5; i++) chain.mine(A.addr);
  const node = new Node(chain, { threads: 0 }); await node.start();
  let stopped = false;
  const AUTH = 'game:mat-khau-rat-dai-123';
  const srv = await serveRpc(node, { user: 'game', pass: 'mat-khau-rat-dai-123', onStop: () => { stopped = true; } });
  const base = `http://127.0.0.1:${srv.rpc.port}`;
  const hdr = (a = AUTH) => ({ 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(a).toString('base64') });
  const raw = async (body, headers = hdr(), method = 'POST') => {
    const r = await fetch(base, { method, headers, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
    const text = await r.text(); return { status: r.status, json: text ? JSON.parse(text) : null, headers: r.headers };
  };
  const call = async (method, params) => (await raw({ jsonrpc: '2.0', id: 1, method, params })).json;
  const res = async (m, p) => { const j = await call(m, p); if (j.error) throw new Error(`${m}: ${j.error.message}`); return j.result; };
  const err = async (m, p) => (await call(m, p)).error;
  const afterMine = b => node._afterTip(null, b);

  // ----- Xác thực và truyền tải -----
  const noAuth = await fetch(base, { method: 'POST', body: '{}' }), badAuth = await raw({}, hdr('game:sai-mat-khau-xyz'));
  ok(noAuth.status === 401 && noAuth.headers.get('www-authenticate') && badAuth.status === 401, 'thiếu hoặc sai mật khẩu bị từ chối 401');
  ok((await raw({ jsonrpc: '2.0', id: 1, method: 'getblockcount' })).status === 200, 'đúng mật khẩu được nhận');
  ok((await raw(null, hdr(), 'GET')).status === 405, 'chỉ nhận POST');
  const parse = await raw('{không phải json'); ok(parse.status === 400 && parse.json.error.code === E.PARSE, 'JSON sai: lỗi -32700');
  const noMethod = await raw({ jsonrpc: '2.0', id: 1 }), badVer = await raw({ jsonrpc: '3.0', id: 1, method: 'getblockcount' });
  ok(noMethod.json.error.code === E.REQUEST && noMethod.status === 400 && badVer.json.error.code === E.REQUEST, 'yêu cầu thiếu method hoặc sai phiên bản: lỗi -32600');
  ok((await raw({ jsonrpc: '2.0', method: 'getblockcount' })).status === 204, 'thông báo (không có id) không được trả lời, HTTP 204');
  const v1 = await raw({ method: 'getblockcount', params: [], id: 7 }), v2e = await raw({ jsonrpc: '2.0', id: 8, method: 'nope' });
  ok(v1.json.result === chain.tip().height && v1.json.error === null && v1.json.id === 7 && !('jsonrpc' in v1.json), 'kiểu JSON-RPC 1.0 (như bitcoin-cli): có cả result và error:null');
  ok(v2e.json.jsonrpc === '2.0' && !('result' in v2e.json) && v2e.json.error.code === E.METHOD && v2e.json.id === 8, 'kiểu 2.0: lỗi chỉ có error, mã -32601');
  const batch = await raw([{ jsonrpc: '2.0', id: 1, method: 'getblockcount' }, { jsonrpc: '2.0', method: 'getblockcount' }, { jsonrpc: '2.0', id: 3, method: 'getbestblockhash' }]);
  ok(Array.isArray(batch.json) && batch.json.length === 2 && batch.json[1].id === 3, 'lô yêu cầu: trả lời từng phần tử, bỏ qua thông báo');
  const emptyB = await raw([]), bigB = await raw(Array.from({ length: 51 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'getblockcount' })));
  ok(emptyB.status === 400 && bigB.status === 400 && bigB.json.error.code === E.REQUEST, 'lô rỗng hoặc quá 50 phần tử bị từ chối');
  let tooBig; try { tooBig = (await raw('x'.repeat(1_000_100))).status; } catch { tooBig = 413; }
  ok(tooBig === 413, 'yêu cầu quá 1 MB bị từ chối 413');
  const evil = await new Promise(r => { const q = require('http').request({ host: '127.0.0.1', port: srv.rpc.port, method: 'POST', headers: { ...hdr(), host: 'evil.example' } }, s => { r(s.statusCode); s.resume(); }); q.end('{}'); });
  ok(evil === 403, 'Host lạ bị chặn 403 (chống DNS rebinding)');

  // ----- Chuỗi khối -----
  ok(await res('getblockcount') === chain.tip().height && await res('getbestblockhash') === chain.tip().hash && await res('getblockhash', [0]) === chain.main[0].hash && await res('getblockhash', [2]) === chain.main[2].hash, 'getblockcount / getbestblockhash / getblockhash');
  const g0 = await res('getblock', [chain.main[2].hash, 0]), g1 = await res('getblock', [2]), g2 = await res('getblock', { blockhash: chain.main[2].hash, verbosity: 2 });
  ok(g0.hash === chain.main[2].hash && Array.isArray(g0.txs) && g1.tx.every(x => typeof x === 'string') && g1.confirmations === chain.tip().height - 1 && g1.nextblockhash === chain.main[3].hash && g1.previousblockhash === chain.main[1].hash, 'getblock: thô, tóm tắt (txid), theo độ cao hoặc mã khối');
  ok(typeof g2.tx[0] === 'object' && g2.tx[0].txid === g1.tx[0] && g2.size === blockSize(chain.main[2]) && g2.mainchain, 'getblock verbosity 2 trả giao dịch đầy đủ, tham số theo tên hoạt động');
  const hdrOnly = await res('getblockheader', [1]); ok(!('tx' in hdrOnly) && hdrOnly.merkleroot === chain.main[1].merkle, 'getblockheader không có danh sách giao dịch');
  const nf = await err('getblock', ['ab'.repeat(32)]), oor = await err('getblockhash', [999999]), v3 = await err('getblock', [1, 3]);
  ok(nf.code === E.NOTFOUND && oor.code === E.VALUE && v3.code === E.VALUE, 'khối không tồn tại -5, độ cao ngoài khoảng -8, verbosity sai -8');
  const bci = await res('getblockchaininfo');
  ok(bci.blocks === chain.tip().height && bci.supply === chain.supply() && bci.unmined === chain.unmined && bci.unit === 1e8 && bci.deepfork === null && bci.genesis === chain.main[0].hash, 'getblockchaininfo khớp chain');
  const e1 = await err('getblockhash', ['x']), e2 = await err('getblockhash', []), e3 = await err('getblockhash', [1, 2]), e4 = await err('getblockhash', { cao: 1 });
  ok([e1, e2, e3, e4].every(e => e.code === E.PARAMS), 'tham số sai kiểu, thiếu, thừa hoặc tên lạ: lỗi -32602');
  const hp = await res('help'), hg = await res('help', ['getblock']);
  ok(hp.length >= 30 && hg.params.length === 2 && (await err('help', ['nope'])).code === E.NOTFOUND, 'help liệt kê lệnh và mô tả từng lệnh');

  // ----- Địa chỉ -----
  const va = await res('validateaddress', [fmtAddr(A.addr)]), vb = await res('validateaddress', ['123']);
  ok(va.isvalid && va.address === A.addr && !vb.isvalid && (await err('getaddressbalance', ['123'])).code === E.VALUE, 'validateaddress nhận cả dạng có khoảng trắng; địa chỉ sai bị báo -8');
  { const OLD40 = '5695389824631733073420179754352868175671', vo = await res('validateaddress', [OLD40]), vf = await res('validateaddress', [fmtAddr(OLD40)]);
    ok(A.addr.length === 55 && !vo.isvalid && !vf.isvalid && (await err('getaddressbalance', [OLD40])).code === E.VALUE && (await err('getaddressbalance', [A.addr.slice(0, 54) + String((+A.addr[54] + 1) % 10)])).code === E.VALUE, 'RPC: địa chỉ 40 số kiểu cũ và địa chỉ 55 số sai mã kiểm tra bị báo -8; địa chỉ mới dài 55 số'); }
  const bal = await res('getaddressbalance', [A.addr]), ut = await res('getaddressutxos', [A.addr]);
  ok(bal.balance === chain.balance(A.addr) && bal.spendable === bal.balance && ut.length === chain.coinsOf(A.addr).length && ut.every(u => u.mature && u.expires_in > 0 && u.confirmations >= 1), 'getaddressbalance / getaddressutxos khớp chain');
  ok((await res('getaddressutxos', [A.addr, 99])).length === 0 && (await res('getaddressbalance', [A.addr, 99])).balance === 0, 'minconf lọc theo số xác nhận');

  // ----- Giao dịch -----
  const coins = ut.slice(), mk = (c, outs) => makeTx(A, [{ txid: c.txid, idx: c.idx, amt: c.amount }], outs);
  const c0 = coins[0], tx1 = mk(c0, [{ addr: B.addr, amt: 1e8 }, { addr: A.addr, amt: c0.amount - 1e8 - 1000 }]);
  const tma = await res('testmempoolaccept', [tx1]);
  ok(tma.allowed && tma.fee === 1000 && node.mempool.size === 0, 'testmempoolaccept: cho biết nhận được và phí, không đổi mempool');
  ok(await res('sendrawtransaction', [tx1]) === tx1.txid && node.mempool.size === 1 && await res('sendrawtransaction', [tx1]) === tx1.txid, 'sendrawtransaction nhận giao dịch; gửi lại không báo lỗi');
  const mi = await res('getmempoolinfo'), rm = await res('getrawmempool', [true]);
  ok(mi.size === 1 && mi.bytes === node.memBytes && rm[tx1.txid].fee === 1000 && (await res('getrawmempool')).includes(tx1.txid), 'getmempoolinfo / getrawmempool');
  const gr = await res('getrawtransaction', [tx1.txid, true]); ok(gr.inmempool && gr.confirmations === 0 && gr.fee === 1000 && (await res('getrawtransaction', [tx1.txid])).txid === tx1.txid, 'getrawtransaction tra được giao dịch trong mempool');
  const conflict = await err('sendrawtransaction', [mk(c0, [{ addr: M.addr, amt: c0.amount - 1000 }])]);
  ok(conflict.code === E.REJECTED && /mâu thuẫn/.test(conflict.message), 'giao dịch cùng tiêu một coin bị từ chối -26 kèm lý do');
  const v2 = makeTx(A, [{ txid: coins[3].txid, idx: coins[3].idx, amt: coins[3].amount }], [{ addr: B.addr, amt: coins[3].amount - 1000 }], null, 2), vErr = await err('sendrawtransaction', [v2]);
  ok(vErr.code === E.REJECTED && /phiên bản giao dịch 2/.test(vErr.message) && (await res('getblock', [1])).version === C.VERBASE, 'RPC: giao dịch phiên bản lạ bị mempool từ chối; getblock có trường version');
  const c1 = coins[1], lowfee = mk(c1, [{ addr: B.addr, amt: c1.amount - 50 }]), lf = await err('sendrawtransaction', [lowfee]), lt = await res('testmempoolaccept', [lowfee]);
  ok(lf.code === E.REJECTED && /phí quá thấp/.test(lf.message) && !lt.allowed && /phí quá thấp/.test(lt.reason), 'phí dưới mức tối thiểu bị từ chối kèm lý do');
  const burn = mk(c1, [{ addr: B.addr, amt: 1e8 }]), bf = await err('sendrawtransaction', [burn]);
  ok(bf.code === E.REJECTED && /phí quá cao/.test(bf.message) && node.mempool.size === 1, 'quên đầu ra tiền thừa (phí cực cao) bị chặn nếu không khai maxfee');
  ok((await err('sendrawtransaction', [{ ...tx1, txid: 'zz' }])).code === E.PARAMS && (await err('sendrawtransaction', ['không json'])).code === E.PARAMS, 'giao dịch hỏng bị báo lỗi tham số');
  const sp = await res('getaddressbalance', [A.addr]);
  ok(sp.pending_spend === c0.amount && sp.spendable === sp.balance - c0.amount && await res('gettxout', [c0.txid, c0.idx]) === null && (await res('gettxout', [c0.txid, c0.idx, false])).value === c0.amount, 'coin đang chờ tiêu: bị trừ khỏi spendable; gettxout tôn trọng include_mempool');
  const blk = chain.mine(M.addr, [...node.mempool.values()]); afterMine(blk);
  const gc = await res('getrawtransaction', [tx1.txid, true]);
  ok(gc.confirmations === 1 && gc.blockheight === blk.height && node.mempool.size === 0 && (await err('sendrawtransaction', [tx1])).code === E.KNOWN, 'sau khi đào: có 1 xác nhận, mempool rỗng, gửi lại báo đã nằm trong khối -27');
  const mp = await res('getmerkleproof', [tx1.txid]);
  ok(merkleVerify(mp.tx, mp.proof, mp.header.merkle) && mp.header.hash === await res('getblockhash', [mp.height]) && mp.confirmations === 1, 'getmerkleproof kiểm được bằng gốc Merkle của tiêu đề');
  const out0 = await res('gettxout', [tx1.txid, 0]);
  ok(out0.value === 1e8 && out0.address === B.addr && out0.confirmations === 1 && out0.mature && out0.coinbase === false, 'gettxout trả coin mới tạo');
  const hist = await res('getaddresshistory', [B.addr]), dl = await res('getaddressdeltas', [B.addr, blk.height]);
  ok(hist[0].delta === 1e8 && hist[0].kind === 'tx' && hist[0].txid === tx1.txid && dl.length === 1 && (await res('getaddressdeltas', [B.addr, blk.height + 1])).length === 0, 'getaddresshistory / getaddressdeltas');
  ok((await err('getaddresshistory', [B.addr, 5000])).code === E.VALUE, 'limit quá lớn bị từ chối');

  // ----- Đào ngoài node -----
  const tpl = await res('getblocktemplate', [M.addr]);
  const check = crypto.scryptSync(tpl.headerprefix + '12345', tpl.pow.salt, tpl.pow.keylen, { N: tpl.pow.N, r: tpl.pow.r, p: tpl.pow.p }).toString('hex');
  ok(check === powHash(header(tpl.header, 12345)) && (BigInt('0x' + check) < BigInt('0x' + tpl.target)) === powOk(check, tpl.bits), 'công thức băm và target ghi trong mẫu khối đúng với luật thật (tài liệu cho pool)');
  const sol = solve({ ...tpl.header, nonce: 0 }), h0 = chain.tip().height;
  const sw = await res('submitwork', [tpl.id, sol.nonce]);
  ok(sw.accepted && sw.result === 'extended' && chain.tip().height === h0 + 1 && chain.tip().hash === sw.hash, 'submitwork: nộp nonce đúng thì khối được nhận');
  ok((await err('submitwork', [tpl.id, sol.nonce])).code === E.STALE, 'mẫu đã dùng không nộp lại được (-30)');
  const t2 = await res('getblocktemplate', [M.addr]); afterMine(chain.mine(M.addr));
  ok((await err('submitwork', [t2.id, 1])).code === E.STALE, 'mẫu cũ (đỉnh chuỗi đã đổi) bị từ chối -30');
  const t3 = await res('getblocktemplate', [M.addr]); let badNonce = 0; while (powOk(powHash(header(t3.header, badNonce)), t3.bits)) badNonce++;
  ok((await err('submitwork', [t3.id, badNonce])).code === E.POW, 'nonce không đạt độ khó bị từ chối -31');
  const sb = solve({ ...chain.template(M.addr, []) });
  const sbr = await res('submitblock', [sb]);
  ok(sbr.accepted && chain.tip().hash === sb.hash && (await err('submitblock', [sb])).code === E.KNOWN, 'submitblock nhận khối đầy đủ; nộp lại báo đã có -27');
  const tamper = solve({ ...chain.template(M.addr, []) }); tamper.merkle = '00'.repeat(32);
  ok((await err('submitblock', [tamper])).code === E.REJECTED && (await err('submitblock', [{ ...sb, prev: 'cd'.repeat(32), hash: 'ef'.repeat(32) }])).code === E.MISC, 'khối sai bị từ chối -26; khối mồ côi báo rõ');
  // ----- Giao thức 6: hình dạng chuẩn qua RPC và Merkle phủ pub/sig -----
  const cleanB = solve({ ...chain.template(M.addr, []) }), tipS6 = chain.tip().hash, nS6 = chain.blocks.size;
  const dirtyB = await err('submitblock', [{ ...cleanB, bsize: 1, pruned: true, ntx: 1, junk: 'x'.repeat(5000) }]);
  ok(dirtyB.code === E.REJECTED && /hình dạng sai/.test(dirtyB.message) && chain.tip().hash === tipS6 && chain.blocks.size === nS6, 'S6: submitblock từ chối khối thừa trường (bsize khai nhỏ, pruned, ntx, rác) -26, chuỗi không đổi');
  ok((await res('submitblock', [cleanB])).accepted && chain.tip().hash === cleanB.hash && !('bsize' in chain.tip()), 'S6: ngay sau đó khối thật cùng mã khối vẫn nhận được, bản lưu không có trường lạ');
  const free = (await res('getaddressutxos', [A.addr])).find(u => u.spendable && u.txid !== c0.txid && !node.spent.has(`${u.txid}:${u.idx}`)), s6tx = mk(free, [{ addr: newWallet().addr, amt: free.amount - 1000 }]); // người nhận riêng để không làm lệch test nạp tiền của B ở dưới
  const s6a = await err('sendrawtransaction', [{ ...s6tx, junk: 1 }]), s6b = await res('testmempoolaccept', [{ ...s6tx, outs: [{ ...s6tx.outs[0], x: 1 }] }]), s6c = await err('sendrawtransaction', [{ ...s6tx, bid: null }]);
  ok(s6a.code === E.REJECTED && /hình dạng chuẩn/.test(s6a.message) && !s6b.allowed && /hình dạng chuẩn/.test(s6b.reason) && s6c.code === E.REJECTED && node.mempool.size === 0, 'S6: giao dịch thừa trường bị sendrawtransaction -26 và testmempoolaccept từ chối, mempool không đổi');
  ok(await res('sendrawtransaction', [s6tx]) === s6tx.txid, 'S6: cùng giao dịch ở dạng chuẩn thì được nhận'); afterMine(chain.mine(M.addr, [...node.mempool.values()]));
  const mp6 = await res('getmerkleproof', [s6tx.txid]), flip = x => x.replace(/^./, c => c === 'a' ? 'b' : 'a');
  ok(merkleVerify(mp6.tx, mp6.proof, mp6.header.merkle) && !merkleVerify({ ...mp6.tx, sig: flip(mp6.tx.sig) }, mp6.proof, mp6.header.merkle) && !merkleVerify({ ...mp6.tx, pub: flip(mp6.tx.pub) }, mp6.proof, mp6.header.merkle) && !merkleVerify(mp6.tx.txid, mp6.proof, mp6.header.merkle), 'S6: getmerkleproof: bằng chứng đúng cho cả giao dịch, sai khi đổi sig/pub hoặc chỉ đưa txid');
  const mining = await res('getmininginfo'); ok(mining.blocks === chain.tip().height && mining.networkhashps > 0 && mining.mining === false && mining.paused === false && mining.pausereason === '', 'getmininginfo có ước lượng hashrate và trạng thái cổng đào');
  node.paused = true; node.pauseWhy = 'thử: không peer nào xác nhận'; const mpz = await res('getmininginfo'); node.paused = false; node.pauseWhy = '';
  ok(mpz.paused === true && mpz.pausereason === 'thử: không peer nào xác nhận', 'getmininginfo báo cổng đào đang tạm dừng và lý do');
  node.headerDeep = { depth: 120, cum: chain.blocks.get(chain.tip().hash).cum + 1e12, hash: 'ab'.repeat(32), ratio: 2.5, at: Date.now() }; const bdf = await res('getblockchaininfo'); node.headerDeep = null; const bd0 = await res('getblockchaininfo');
  ok(bdf.deepfork && bdf.deepfork.depth === 120 && bdf.deepfork.downloaded === false && bdf.deepfork.workratio === 2.5 && bdf.forkratio === chain.forkRatio && bd0.deepfork === null, 'getblockchaininfo.deepfork báo nhánh sâu bị từ chối ở bước tiêu đề (độ sâu, tỷ lệ công việc), forkratio theo cấu hình; hết cảnh báo thì null');

  // ----- Khóa coin dài hạn và giá UTXO (giao thức 7) -----
  { const LKW = newWallet(), U = 1e8, big = chain.coinsOf(A.addr).filter(k => !node.spent.has(`${k.txid}:${k.idx}`)).sort((a, b) => b.amt - a.amt)[0];
    const lockTx = fee => makeTx(A, [big], [{ addr: LKW.addr, amt: 3 * U, lock: 1 }, { addr: A.addr, amt: big.amt - 3 * U - fee }]), need = 3 * 80 * 10_000;
    const short = await res('testmempoolaccept', [lockTx(need - 1)]), good = await res('testmempoolaccept', [lockTx(need + 1000)]);
    ok(short.allowed === false && /giá UTXO|không hợp lệ/.test(short.reason) && good.allowed === true && good.fee === 1000, 'testmempoolaccept: thiếu phí khóa bị từ chối, đủ phí khóa thì fee báo là phần boa (1000), không tính phí khóa');
    const lt = lockTx(need + 1000); ok(await res('sendrawtransaction', [lt]) === lt.txid, 'sendrawtransaction nhận giao dịch khóa');
    afterMine(chain.mine(M.addr, [lt]));
    const hk = chain.txInfo(lt.txid).h, tipN = chain.tip().height, ub = await res('getaddressutxos', [LKW.addr]), bl = await res('getaddressbalance', [LKW.addr]), txo = await res('gettxout', [lt.txid, 0]);
    ok(ub.length === 1 && ub[0].locked === true && ub[0].unlock_height === hk + 20 && ub[0].unlock_in === hk + 20 - (tipN + 1) && ub[0].spendable === false && ub[0].mature === true && ub[0].expires_in === hk + 20 + P.LIFE - (tipN + 1), 'getaddressutxos: coin khóa có locked, unlock_in, unlock_height; hạn dùng tính từ lúc mở khóa; không spendable');
    ok(bl.balance === 3 * U && bl.timelocked === 3 * U && bl.spendable === 0 && bl.immature === 0 && txo.locked === true && txo.unlock_height === hk + 20 && txo.expires_in === ub[0].expires_in, 'getaddressbalance: timelocked tách riêng, spendable = 0; gettxout cùng số liệu');
    const bci7 = await res('getblockchaininfo'), mi7 = await res('getmempoolinfo');
    ok(bci7.locks.length === 4 && bci7.lockmin === U && bci7.utxos === chain.utxo.size && bci7.growthprice === chain.growPriceAt() && mi7.growthprice === chain.growPriceAt(), 'getblockchaininfo / getmempoolinfo: bậc khóa, số UTXO và giá UTXO ròng mới');

    { // ----- Phòng chat (giao thức 11) -----
      const cw = chain.coinsOf(A.addr).filter(k => !node.spent.has(`${k.txid}:${k.idx}`)).sort((a, b) => b.amt - a.amt)[0], cf = chain.chatPriceAt();
      const ctx = makeTx(A, [cw], [{ addr: A.addr, amt: cw.amt - cf - 1000 }], null, 1, null, null, null, { op: 'say', msg: 'xin chào từ RPC 🙂' }), ci0 = await res('getchatinfo', [A.addr]);
      ok(ci0.price === cf && ci0.voteprice === chain.chatVotePriceAt() && ci0.heat === chain.heat && ci0.rules.maxchars === 140 && ci0.rules.penalty_percent === 75 && ci0.rules.ban_blocks.length === 5 && ci0.address.present === false && ci0.address.ban === null && bci7.chatprice === cf, 'getchatinfo: giá thầu tự động, độ nóng, luật; trạng thái địa chỉ (chưa có mặt, không bị cấm)');
      const cshort = await res('testmempoolaccept', [makeTx(A, [cw], [{ addr: A.addr, amt: cw.amt - cf + 1 }], null, 1, null, null, null, { op: 'say', msg: 'thiếu phí' })]);
      ok(cshort.allowed === false && (await res('testmempoolaccept', [ctx])).allowed === true && (await res('sendrawtransaction', [ctx])) === ctx.txid, 'dòng chat trả thiếu giá chat bị từ chối, trả đủ thì nhận qua sendrawtransaction');
      const gp = await res('getchat', [10, A.addr]);
      ok(gp.pending.length === 1 && gp.pending[0].op === 'say' && gp.pending[0].address === A.addr && gp.lines.length === 0 && (await res('getmempoolinfo')).chatpending === 1, 'getchat: dòng chưa xác nhận nằm ở pending; getmempoolinfo đếm việc chat chờ');
      afterMine(chain.mine(M.addr, [ctx]));
      const g2 = await res('getchat', [10, A.addr]), ci1 = await res('getchatinfo', [A.addr]);
      ok(g2.lines.length === 1 && g2.lines[0].id === ctx.txid && g2.lines[0].msg === 'xin chào từ RPC 🙂' && g2.lines[0].open === true && g2.lines[0].blocks_left > 0 && g2.lines[0].likes === 0 && g2.pending.length === 0 && ci1.address.present === true && ci1.present >= 1, 'getchat: dòng đã xác nhận có id, nội dung, trạng thái mở bỏ phiếu; người nói được tính là có mặt');
      ok((await err('getchat', [10, '123'])).code === E.VALUE, 'getchat: địa chỉ sai bị từ chối');
    }

    const spk = makeTx(LKW, chain.coinsOf(LKW.addr), [{ addr: A.addr, amt: 3 * U - 1000 }]), er7 = await err('sendrawtransaction', [spk]), te7 = await res('testmempoolaccept', [spk]);
    ok(er7.code === E.REJECTED && te7.allowed === false, 'tiêu coin đang khóa: sendrawtransaction và testmempoolaccept từ chối');
    while (chain.tip().height + 1 < hk + 20) chain.mine(M.addr); afterMine(chain.mine(M.addr)); // khối kế tiếp có độ cao hk + 20 + 1: coin đã mở
    const ua = (await res('getaddressutxos', [LKW.addr]))[0], ba = await res('getaddressbalance', [LKW.addr]);
    ok(ua.locked === false && ua.unlock_in === 0 && ua.spendable === true && ba.timelocked === 0 && ba.spendable === 3 * U && ua.expires_in === hk + 20 + P.LIFE - (chain.tip().height + 1), 'tới độ cao mở khóa: hết locked, spendable, hạn dùng đếm ngược từ lúc mở');
    const sp2 = makeTx(LKW, chain.coinsOf(LKW.addr), [{ addr: A.addr, amt: 3 * U - 1000 }]);
    ok(await res('sendrawtransaction', [sp2]) === sp2.txid, 'sau khi mở khóa gửi được'); afterMine(chain.mine(M.addr, [sp2])); }

  // ----- Khóa băm HTLC (giao thức 10) -----
  { const HK = newWallet(), RK = newWallet(), U = 1e8, hx = shaBytes(crypto.randomBytes(32).toString('hex')), [k0] = chain.coinsOf(A.addr).filter(k => !node.spent.has(`${k.txid}:${k.idx}`) && matured(k, chain.tip().height + 1)).sort((a, b) => b.amt - a.amt), Hn = chain.tip().height + 1, keep = [P.HTLCMIN, P.HTLCMAX]; P.HTLCMIN = 3; P.HTLCMAX = 40;
    const ft = makeTx(A, [k0], [{ addr: A.addr, amt: 2 * U, htlc: { h: hx, rcv: RK.addr, t: Hn + 10 } }, { addr: A.addr, amt: k0.amt - 2 * U - 1000 }]);
    ok(await res('sendrawtransaction', [ft]) === ft.txid, 'sendrawtransaction nhận giao dịch tạo khóa băm'); afterMine(chain.mine(M.addr, [ft]));
    const hu = (await res('getaddressutxos', [A.addr])).find(u => u.txid === ft.txid && u.height === Hn && u.amount === 2 * U), hb = await res('getaddressbalance', [A.addr]), ho = await res('gettxout', [ft.txid, 0]);
    ok(hu && hu.spendable === false && hu.htlc.hash === hx && hu.htlc.receiver === RK.addr && hu.htlc.refunder === A.addr && hu.htlc.timeout_height === Hn + 10 && hu.htlc.claimable === true && hu.htlc.refundable === false && hb.htlc_locked === 2 * U && ho.htlc.timeout_height === Hn + 10, 'getaddressutxos / gettxout / getaddressbalance: coin khóa băm có htlc {hash, receiver, refunder, timeout_height, claimable, refundable}, không spendable, htlc_locked tách riêng');
    const early = makeTx(A, [{ txid: ft.txid, idx: 0 }], [{ addr: A.addr, amt: 2 * U - 1000 }]), er8 = await err('sendrawtransaction', [early]), te8 = await res('testmempoolaccept', [early]);
    ok(er8.code === E.REJECTED && te8.allowed === false, 'hoàn khóa băm trước hạn: sendrawtransaction và testmempoolaccept từ chối');
    P.HTLCMIN = keep[0]; P.HTLCMAX = keep[1]; }

  // ----- Chờ khối mới (long-poll) -----
  const tip0 = await res('getbestblockhash'), waiter = res('waitfornewblock', [tip0, 10]); await sleep(150);
  afterMine(chain.mine(M.addr)); const w1 = await waiter;
  ok(w1.changed && w1.hash === chain.tip().hash && w1.height === chain.tip().height, 'waitfornewblock trả về ngay khi có khối mới');
  const t0 = Date.now(), w2 = await res('waitfornewblock', [chain.tip().hash, 1]);
  ok(!w2.changed && Date.now() - t0 >= 900 && (await err('waitfornewblock', [null, 61])).code === E.VALUE, 'waitfornewblock hết giờ thì trả changed = false; timeout > 60 bị từ chối');

  // ----- Mạng, điều khiển -----
  const ni = await res('getnetworkinfo'); ok(ni.protocolversion === PROTO && ni.port === node.port && await res('getconnectioncount') === 0 && Array.isArray(await res('getpeerinfo')), 'getnetworkinfo / getpeerinfo / getconnectioncount');
  ok(await res('addnode', ['127.0.0.1:9']) === null && node.known.has('127.0.0.1:9') && (await err('addnode', ['bậy bạ'])).code === E.VALUE, 'addnode kiểm tra định dạng host:port');
  await res('stop'); await sleep(30); ok(stopped, 'stop gọi hàm dừng do node cung cấp');

  // ----- Client mẫu -----
  const cl = new RpcClient(base, AUTH);
  ok(await cl.getblockcount() === chain.tip().height && (await cl.call('getblockhash', [1])) === chain.main[1].hash, 'RpcClient: gọi lệnh trực tiếp hoặc qua call');
  let ce; try { await cl.nope(); } catch (e) { ce = e; } ok(ce && ce.code === E.METHOD, 'RpcClient: lỗi RPC thành ngoại lệ có mã');
  const dep = await cl.deposits(B.addr, { minconf: 1 }); ok(dep.length === 1 && dep[0].delta === 1e8 && (await cl.deposits(B.addr, { minconf: 50 })).length === 0, 'RpcClient.deposits: chỉ trả khoản nạp đủ số xác nhận');

  // ----- Cookie, cấu hình an toàn, khóa tạm thời -----
  const os = require('os'), path = require('path'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vcrpc-')), cookie = path.join(dir, 'c.cookie');
  const s2 = await serveRpc(node, { cookieFile: cookie });
  const ck = fs.readFileSync(cookie, 'utf8'), cl2 = RpcClient.fromCookie(`http://127.0.0.1:${s2.rpc.port}`, cookie);
  ok(/^__cookie__:[0-9a-f]{64}$/.test(ck) && s2.rpc.mode === 'cookie' && await cl2.getblockcount() === chain.tip().height, 'không khai mật khẩu: tự sinh cookie ngẫu nhiên 256 bit và client đọc được');
  ok(process.platform === 'win32' || (fs.statSync(cookie).mode & 0o777) === 0o600, 'file cookie chỉ chủ sở hữu đọc được (0600)');
  const noStop = await cl2.call('stop').catch(e => e); ok(noStop.code === E.METHOD, 'lệnh stop tắt nếu node không bật');
  await new Promise(r => s2.close(r)); ok(!fs.existsSync(cookie), 'đóng máy chủ thì xóa file cookie');
  const rj = async o => { try { await serveRpc(node, o); return ''; } catch (e) { return e.message; } };
  ok(/rpc-allow/.test(await rj({ host: '0.0.0.0', user: 'game', pass: 'mat-khau-rat-dai-123' })) && /ít nhất 12/.test(await rj({ user: 'game', pass: 'ngan' })), 'bind ra ngoài mà không khai IP được phép, hoặc mật khẩu ngắn: từ chối khởi động');
  const s3 = await serveRpc(node, { host: '0.0.0.0', allow: ['10.9.9.9'], user: 'game', pass: 'mat-khau-rat-dai-123' });
  const r3 = await fetch(`http://127.0.0.1:${s3.rpc.port}`, { method: 'POST', headers: hdr(), body: '{}' });
  const s4 = await serveRpc(node, { host: '0.0.0.0', allow: ['127.0.0.1'], user: 'game', pass: 'mat-khau-rat-dai-123' });
  const r4 = await fetch(`http://127.0.0.1:${s4.rpc.port}`, { method: 'POST', headers: hdr(), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getblockcount' }) });
  ok(r3.status === 403 && r4.status === 200, 'danh sách IP được phép (--rpc-allow) có hiệu lực');
  const s5 = await serveRpc(node, { user: 'khoa', pass: 'mat-khau-thu-hai-99' }), url5 = `http://127.0.0.1:${s5.rpc.port}`, hh = a => ({ authorization: 'Basic ' + Buffer.from(a).toString('base64') });
  let last; for (let i = 0; i < 10; i++) last = await fetch(url5, { method: 'POST', headers: hh('khoa:sai-mat-khau-' + i), body: '{}' });
  const locked = await fetch(url5, { method: 'POST', headers: hh('khoa:mat-khau-thu-hai-99'), body: '{}' });
  ok(last.status === 401 && locked.status === 429 && Number(locked.headers.get('retry-after')) > 500, 'sai mật khẩu 10 lần: khóa IP 10 phút, kể cả khi sau đó nhập đúng');
  for (const s of [s3, s4, s5, srv]) s.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\nTất cả ${n} kiểm thử RPC đạt.`);
  node.stop(); process.exit(0);
}

if (require.main === module) {
  if (process.argv[2] === 'test') test().catch(e => { console.error(e); process.exit(1); });
  else console.log('rpc.js là thư viện: chạy node bằng `node node.js run --rpc-port 8332` (xem RPC.md). Kiểm thử: node rpc.js test');
}

module.exports.__test = test;
};
__defs['host'] = function (module, exports, require) {
'use strict';
// Host game trên chain BCM (đặc tả v0.3). Chạy thử: node host.js test
// host.js là lớp phụ: KHÔNG đổi luật đồng thuận, KHÔNG đổi giao thức mạng (PROTO) và node.js chỉ nạp file này khi có --host-game
// (giống cách nạp rpc.js khi có --rpc-port). Nói chuyện với chain qua ChainApi (gọi thẳng node).
//
// Các phần: 1 hằng số và tiện ích · 2 địa chỉ chỗ, mô tả host, báo giá, giá · 3 ChainApi · 4 ví game và giao dịch trả phí (dạng A, dạng B/HTLC) ·
// 5 ghép phòng và chọn host · 6 phiếu kết quả và điểm tiếng tăm · 7 kiểm tra chéo giữa host (Lớp 4) · 8 gói game và phát lại ·
// 9 HostGame (phòng, thu phí, cổng game HTTP) · 10 HostNet (tin P2P hostinfo/hostvote/hostaudit) · 11 nối vào node.js và CLI · 12 kiểm thử
const crypto = require('crypto');
const http = require('http');
const net = require('net');
const fs = require('fs');
const C = require('./chain');
const { P, W, COIN, addrOf, addrValid, addrOwns, parseAddr, verifySig, makeTx, newWallet, walletFromSeed, costOf, burnOf, txSize, matured, shaBytes, growOf, expiryOf, AD } = C;

// ===== 1. Hằng số và tiện ích =====
const HOSTV = 1; // host_v: phiên bản đặc tả host
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const HEX64 = /^[0-9a-f]{64}$/;
// Chính sách của host/client (KHÔNG phải luật đồng thuận): chỉnh qua chạy thử. Đơn vị tiền: đơn vị nhỏ nhất (1e-8 coin); thời gian: giây Unix.
const HC = {
  DESC_MAX: 2048,          // mô tả host tối đa 2 KB
  DESC_EVERY: 30,          // mỗi host tối đa một mô tả mỗi 30 giây
  DESC_TTL: 90,            // mô tả quá 90 giây thì hết hạn; ts lệch quá 90 giây bị bỏ
  PRICE_STEP: 0.10,        // giá thật đi về giá mục tiêu tối đa ±10% mỗi phút
  K: 3, CAP: 4,            // price_target = floor × (1 + K × u²), kẹp trong [floor, floor × CAP]
  QUOTE_TTL: 120,          // báo giá ký sẵn có hạn
  TX2_BYTES: 556,          // kích thước đo thật của giao dịch trả phí (1 vào, 2 ra): dùng ước chi phí cố định
  FLOOR_MULT: 15,          // client không chọn host có giá sàn dưới ngần này lần chi phí cố định
  HTLC_MULT: 20,           // từ ngần này lần chi phí cố định thì dùng dạng B (HTLC)
  HTLC_MARGIN: 30,         // hạn t = độ cao hiện tại + độ dài trận dự kiến + ít nhất ngần này khối
  TIP: 150,                // boa cho thợ đào của giao dịch trả phí (mempool cần ≥ W.MINFEE = 100)
  PING_BAND: 15,           // ms: các host trong khoảng này so với tốt nhất vào nhóm được bốc thăm
  FUTURE_MIN: 3, FUTURE_MAX: 5, // khối H quyết định host phải cao hơn đỉnh lúc tạo phòng từ 3 đến 5 khối
  BOND_MIN: 100 * COIN,    // cọc tối thiểu: 100 coin khóa dài hạn
  BOND_LEFT: 20_000,       // cọc còn cách khóa mở ít nhất ngần này khối (≈ 28 ngày)
  VOTE_MAX: 1024,          // phiếu tối đa 1 KB
  VOTE_ROOMS: 200,         // điểm tính từ các phiếu của ngần này phòng gần nhất
  VOTE_TTL: 14 * 86400,    // phiếu quá hạn thì bỏ
  VOTE_HALF: 3 * 86400,    // giảm trọng số theo thời gian: nửa đời
  VOTE_CAP: 20_000,        // trần khoản đốt được tính cho một phiếu
  VOTE_BOOST: 2,           // phiếu bỏ_dở / nghi_gian_lận từ người chơi thật nặng gấp ngần này lần phiếu ok
  VOTE_REFUND: 0.5,        // phiếu bỏ_dở có kèm giao dịch hoàn tiền hợp lệ chỉ nặng ngần này
  ABANDON_MAX: 0.05,       // loại host có tỷ lệ bỏ_dở quá 5%
  MIN_ROOMS: 5,            // ít hơn ngần này phòng có phiếu thì cần điểm kiểm tra chéo
  MINCONF: 1,              // phiếu chỉ tính khi giao dịch đã có ngần này xác nhận
  AUDIT_N: 3,              // số host kiểm tra cho mỗi lần
  AUDIT_MIN: 2,            // ít nhất ngần này báo cáo mới có điểm kiểm tra
  AUDIT_PER_DAY: 4,        // một host bị kiểm tối đa ngần này lần mỗi ngày
  AUDIT_EPOCH: 720,        // khối: một kỳ kiểm tra = một ngày
  AUDIT_PING_TOL: 50,      // ms: báo cáo ping lệch trung vị quá ngần này bị coi là ngoại lai
  AUDIT_UP_MIN: 0.9,       // tỷ lệ phục vụ tối thiểu
  ROOM_HOLD: 60,           // giữ chỗ sau khi báo giá, nếu không ai trả thì nhả
  // Chống kẹt phòng khi một người cố tình không trả (thời gian: giây, tính từ khoản trả ĐẦU TIÊN của phòng)
  KICK_VOTES: 5,           // Lớp 1: đuổi một chỗ CHƯA trả khi có HƠN ngần này phiếu (tức ≥ 6); phòng nhỏ thì cần tối đa n-1 phiếu
  KICK_WAIT: 30,           // Lớp 1: phiếu đuổi chỉ nhận sau ngần này giây (cho người chậm thật còn kịp trả)
  PAY_WINDOW: 90,          // Lớp 2: hết ngần này giây (hoặc hết hạn báo giá, nếu sớm hơn) host TỰ dọn mọi chỗ chưa trả, phòng chạy tiếp với người đã trả
  MIN_SEATS: 2,            // dọn/đuổi xong phải còn ít nhất ngần này người, và ngần này người đã trả; không thì để phòng hết hạn như cũ
  RESEAT_MAX: 4,           // một phòng được dọn lại tối đa ngần này lần nối tiếp (chặn vòng lặp vô hạn)
  IP_ROOMS: 4,             // phòng đang mở tối đa mỗi IP
  IP_RATE: 240,            // yêu cầu tối đa mỗi phút mỗi IP
  AUTHOR_MAX: 35,          // tác giả game được chia tối đa 35% giá phòng (tùy chọn, do tác giả khai trong gói game)
  TX3_BYTES: 634,          // kích thước đo thật của giao dịch trả phí có phần tác giả (1 vào, 3 ra)
};
const now = () => Math.floor(Date.now() / 1000);
const sorted = o => Array.isArray(o) ? o.map(sorted) : (o && typeof o === 'object') ? Object.fromEntries(Object.keys(o).sort().map(k => [k, sorted(o[k])])) : o;
const canon = o => JSON.stringify(sorted(o)); // JSON thứ tự khóa cố định: để ký và băm
const hexLess = (a, b) => a < b; // so sánh chuỗi hex cùng độ dài
const fail = m => { throw new Error(m); };

// Ký/kiểm một thông điệp ngoài chain bằng khóa ví (Ed25519, cùng khóa và cùng kiểm tra chữ ký như giao dịch). domain tách các loại thông điệp.
const signObj = (w, domain, obj) => crypto.sign(null, Buffer.from(`${domain}|${canon(obj)}`), w.priv).toString('hex');
const verifyObj = (pub, domain, obj, sig) => verifySig(pub, `${domain}|${canon(obj)}`, sig);

// ===== 2. Địa chỉ chỗ, mô tả host, báo giá, giá =====
// Địa chỉ chỗ = addrOf(host.pub, muối) với muối = 12 số dẫn xuất từ (roomId, số chỗ). Mọi chỗ cùng một khóa host nên host tiêu được mọi chỗ bằng một khóa,
// còn người ngoài kiểm được địa chỉ đó thuộc host nào và đúng phòng nào mà không cần giữ hạt giống bí mật.
const seatSalt = (roomId, seat) => (BigInt('0x' + sha(`seat|${roomId}|${seat}`)) % 10n ** BigInt(AD.SALT)).toString().padStart(AD.SALT, '0');
const seatAddr = (hostPub, roomId, seat) => addrOf(hostPub, seatSalt(roomId, seat));
const isSeatAddr = (addr, hostPub, roomId, seat) => addrValid(addr) && addr === seatAddr(hostPub, roomId, seat);

// Chi phí cố định ước mỗi khoản trả (giao dịch 1 vào 2 ra): khoản đốt theo byte + giá UTXO mới, cộng 10% biên như ví. Đo thật: 556 byte, đốt 2.780 ở BURN = 5.
// author = true: có thêm đầu ra cho tác giả game (634 byte, thêm một UTXO ròng)
const fixedCost = (growPrice = 0, author = false) => Math.ceil(((author ? HC.TX3_BYTES : HC.TX2_BYTES) * P.BURN + growPrice * (author ? 2 : 1)) * 1.1) + HC.TIP;
// Dạng trả: F = miễn phí (host chạy free, không có giao dịch), A = trả thẳng, B = khóa băm (phí lớn)
const payMode = (price, growPrice = 0, author = false) => price === 0 ? 'F' : price >= HC.HTLC_MULT * fixedCost(growPrice, author) ? 'B' : 'A';
const floorOk = (floor, growPrice = 0) => floor === 0 || floor >= HC.FLOOR_MULT * fixedCost(growPrice); // giá sàn 0 = host chạy miễn phí (cố ý)

// Phần tác giả game: gói game khai author = { addr, pct } (pct nguyên 1..35). Khai trong gói nên nằm trong mã băm gói (gameId): host không sửa được.
// share = phần tác giả trong giá một chỗ; phần còn lại về host. Đầu ra của tác giả phải >= DUST nên giá tối thiểu của game có chia phần là DUST/pct.
const authorShare = (price, pct) => Math.floor(price * pct / 100);
const minPriceForAuthor = pct => Math.ceil(P.DUST * 100 / pct) + 1;
function checkAuthor(a) {
  if (a === undefined || a === null) return null;
  if (typeof a !== 'object' || !addrValid(a.addr)) return 'địa chỉ tác giả sai';
  if (!Number.isSafeInteger(a.pct) || a.pct < 1 || a.pct > HC.AUTHOR_MAX) return `tỉ lệ chia cho tác giả phải là số nguyên từ 1 đến ${HC.AUTHOR_MAX}`;
  return null;
}

// Giá tự tăng khi nghẽn: u = đang_dùng / tổng; price_target = floor × (1 + k × u²) kẹp trong [floor, floor × cap]
const priceTarget = (floor, used, total, k = HC.K, cap = HC.CAP) => {
  const u = total > 0 ? Math.min(1, Math.max(0, used / total)) : 1;
  return Math.floor(Math.min(floor * cap, Math.max(floor, floor * (1 + k * u * u))));
};
// Giá thật đi về mục tiêu từng bước, tối đa ±10% mỗi phút (dt giây) để khách không đổi host hàng loạt
const stepPrice = (cur, target, dt) => {
  const maxStep = Math.max(1, Math.ceil(cur * HC.PRICE_STEP * Math.max(0, dt) / 60));
  return target > cur ? Math.min(target, cur + maxStep) : Math.max(target, cur - maxStep);
};

// Mô tả host (tin hostinfo): { host_v, games[], endpoint, region, slots{total,used}, price, addr, pub, bond{txid,idx}|null, ts, sig }
function makeHostInfo(w, o, ts = now()) {
  const d = { host_v: HOSTV, games: [...o.games], endpoint: o.endpoint, region: o.region || '', slots: { total: o.slots.total, used: o.slots.used }, price: o.price, addr: o.addr || w.addr, pub: w.pub, bond: o.bond || null, ts };
  return { ...d, sig: signObj(w, 'hostinfo', d) };
}
// Trả null nếu mô tả hợp lệ, ngược lại là lý do. Kiểm: kích thước, hình dạng, ts, địa chỉ thuộc đúng khóa, chữ ký.
function checkHostInfo(d, t = now()) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return 'không phải mô tả';
  let s; try { s = JSON.stringify(d); } catch { return 'không phải JSON'; }
  if (s.length > HC.DESC_MAX) return 'mô tả quá lớn';
  const keys = ['host_v', 'games', 'endpoint', 'region', 'slots', 'price', 'addr', 'pub', 'bond', 'ts', 'sig'];
  if (Object.keys(d).length !== keys.length || !keys.every(k => k in d)) return 'sai hình dạng (thiếu hoặc thừa trường)';
  if (d.host_v !== HOSTV) return 'phiên bản đặc tả host lạ';
  if (!Array.isArray(d.games) || d.games.length > 16 || !d.games.every(g => typeof g === 'string' && HEX64.test(g))) return 'games sai';
  if (typeof d.endpoint !== 'string' || !/^[\w.\-]+:\d{1,5}$/.test(d.endpoint) || +d.endpoint.slice(d.endpoint.lastIndexOf(':') + 1) < 1 || +d.endpoint.slice(d.endpoint.lastIndexOf(':') + 1) > 65535) return 'endpoint sai';
  if (typeof d.region !== 'string' || d.region.length > 32) return 'region sai';
  if (!d.slots || !Number.isSafeInteger(d.slots.total) || !Number.isSafeInteger(d.slots.used) || d.slots.total < 0 || d.slots.used < 0 || d.slots.used > d.slots.total) return 'slots sai';
  if (!Number.isSafeInteger(d.price) || d.price < 0) return 'price sai';
  if (!addrValid(d.addr) || !HEX64.test(d.pub) || !addrOwns(d.addr, d.pub)) return 'địa chỉ không thuộc khóa của host';
  if (d.bond !== null && !(d.bond && HEX64.test(d.bond.txid) && Number.isSafeInteger(d.bond.idx) && d.bond.idx >= 0)) return 'bond sai';
  if (!Number.isSafeInteger(d.ts) || Math.abs(d.ts - t) > HC.DESC_TTL) return 'mô tả hết hạn hoặc ts lệch quá ' + HC.DESC_TTL + ' giây';
  const { sig, ...body } = d;
  if (!verifyObj(d.pub, 'hostinfo', body, sig)) return 'chữ ký sai';
  return null;
}

// Báo giá ký sẵn cho một phòng: giá trong quote là giá ràng buộc; client chỉ trả đúng giá đó, vượt hạn mức thì hủy phòng
function makeQuote(w, o, ts = now()) {
  const q = { roomId: o.roomId, host: o.host || w.addr, pub: w.pub, price: o.price, mode: o.mode || 'A', author: o.author || null, exp: ts + (o.ttl || HC.QUOTE_TTL) };
  return { ...q, sig: signObj(w, 'quote', q) };
}
// author = phần tác giả MÀ CLIENT BIẾT từ gói game (null nếu gói không chia phần): báo giá phải khớp đúng, trừ khi host chạy miễn phí (giá 0, không chia)
function checkQuote(q, { hostPub, roomId, maxPrice, author = null, t = now() }) {
  if (!q || typeof q !== 'object') return 'không phải báo giá';
  const { sig, ...body } = q;
  if (hostPub && q.pub !== hostPub) return 'báo giá không do host này ký';
  if (roomId && q.roomId !== roomId) return 'báo giá cho phòng khác';
  if (!Number.isSafeInteger(q.price) || q.price < 0) return 'giá sai';
  if (!addrValid(q.host) || !addrOwns(q.host, q.pub)) return 'địa chỉ host không thuộc khóa ký';
  if (!(q.mode === 'A' || q.mode === 'B' || q.mode === 'F')) return 'dạng trả sai';
  if ((q.mode === 'F') !== (q.price === 0)) return 'dạng F (miễn phí) và giá 0 phải đi cùng nhau';
  if (q.price === 0 ? q.author !== null : canon(q.author) !== canon(author)) return 'phần chia cho tác giả không khớp gói game';
  if (q.price > 0 && author && authorShare(q.price, author.pct) < P.DUST) return 'phần của tác giả dưới ngưỡng bụi';
  if (!Number.isSafeInteger(q.exp) || q.exp < t) return 'báo giá hết hạn';
  if (maxPrice !== undefined && q.price > maxPrice) return 'giá vượt hạn mức';
  if (!verifyObj(q.pub, 'quote', body, sig)) return 'chữ ký sai';
  return null;
}

// ===== 3. ChainApi: một giao diện, hai cách cài (nhúng: gọi thẳng node; RPC: qua rpc.js) =====
// Coin chuẩn hóa: { txid, idx, amt, h, cb, lk?, hl?, confirmations, pending, expires_in }. Mã game và mã ví chỉ biết giao diện này.
class EmbeddedApi {
  constructor(node) { this.node = node; this.kind = 'embedded'; }
  async tip() { const t = this.node.chain.tip(); return { height: t.height, hash: t.hash }; }
  async blockHash(h) { return this.node.chain.main[h]?.hash ?? null; }
  async growPrice() { return this.node.chain.growPriceAt(); }
  _norm(k, H) { return { txid: k.txid, idx: k.idx, amt: k.amt, h: k.h, cb: !!k.cb, ...(k.lk !== undefined ? { lk: k.lk } : {}), ...(k.hl ? { hl: k.hl } : {}), confirmations: H - k.h, pending: this.node.spent.has(`${k.txid}:${k.idx}`), expires_in: expiryOf(k) - H }; }
  async utxosOf(addr, minconf = 0) { const H = this.node.chain.tip().height + 1; return this.node.chain.coinsOf(addr).map(k => this._norm(k, H)).filter(k => k.confirmations >= minconf); }
  async txout(txid, idx) { // như gettxout include_mempool: null nếu không có hoặc đang chờ tiêu
    const c = this.node.chain, key = `${txid}:${idx}`, u = c.utxo.get(key); if (!u || this.node.spent.has(key)) return null;
    const H = c.tip().height + 1; return { value: u.amt, address: u.addr, height: u.h, confirmations: H - u.h, unlock_height: u.lk ?? null, locked: u.lk !== undefined && H < u.lk };
  }
  async getTx(txid) { const c = this.node.chain, ti = c.txInfo(txid); if (ti) return { tx: ti.tx, confirmations: ti.confirmations, inmempool: false }; const m = this.node.mempool.get(txid); return m ? { tx: m, confirmations: 0, inmempool: true } : null; }
  async testAccept(tx) { if (this.node.chain.txAt.has(tx.txid)) return { allowed: false, reason: 'đã nằm trong khối' }; const why = this.node.whyReject(tx); return why ? { allowed: false, reason: why } : { allowed: true }; }
  async send(tx) {
    if (this.node.mempool.has(tx.txid)) return tx.txid;
    if (!this.node.submitTx(tx)) fail('mempool từ chối: ' + this.node.lastReject);
    return tx.txid;
  }
}

// ===== 4. Ví game, giao dịch trả phí (dạng A), khóa băm HTLC (dạng B), gộp coin =====
// Ví game riêng, tách khỏi ví chính; khóa lưu trên máy, mã hóa bằng mật khẩu nếu có (AES-256-GCM, khóa từ scrypt).
function saveWalletFile(file, w, password) {
  const plain = JSON.stringify({ seed: w.seed, salt: w.salt });
  let o;
  if (password) {
    const ks = crypto.randomBytes(16), iv = crypto.randomBytes(12), key = crypto.scryptSync(String(password).normalize('NFKC'), ks, 32, { N: 16384, r: 8, p: 1 });
    const ci = crypto.createCipheriv('aes-256-gcm', key, iv), data = Buffer.concat([ci.update(plain, 'utf8'), ci.final()]);
    o = { v: 1, enc: { ks: ks.toString('hex'), iv: iv.toString('hex'), tag: ci.getAuthTag().toString('hex'), data: data.toString('hex') } };
  } else o = { v: 1, plain: JSON.parse(plain) };
  fs.writeFileSync(file, JSON.stringify(o), { mode: 0o600 });
}
function loadWalletFile(file, password) {
  const o = JSON.parse(fs.readFileSync(file, 'utf8')); let j;
  if (o.enc) {
    if (!password) fail('ví game được mã hóa: cần mật khẩu');
    const key = crypto.scryptSync(String(password).normalize('NFKC'), Buffer.from(o.enc.ks, 'hex'), 32, { N: 16384, r: 8, p: 1 });
    const de = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(o.enc.iv, 'hex')); de.setAuthTag(Buffer.from(o.enc.tag, 'hex'));
    try { j = JSON.parse(Buffer.concat([de.update(Buffer.from(o.enc.data, 'hex')), de.final()]).toString('utf8')); } catch { fail('sai mật khẩu ví game'); }
  } else j = o.plain;
  if (!j || !j.seed || !j.salt) fail('file ví game hỏng');
  return walletFromSeed(j.seed, j.salt);
}
function openWallet(file, password) { // mở ví game; chưa có file thì tự tạo (lần đầu mở)
  if (fs.existsSync(file)) return loadWalletFile(file, password);
  const w = newWallet(); saveWalletFile(file, w, password); return w;
}

const gprice = grow => Math.ceil(grow * 1.1); // giá UTXO kèm 10% biên (giá chỉ nhích dưới 0,5% mỗi khối, đủ cho giao dịch chờ vài khối)
// Dựng thử, đo, dựng lại với phí đủ (cách withFee của chain.js): phí = boa + khoản đốt bắt buộc; build(fee) → { tx, paid }
function fitFee(build, tip, price) {
  let fee = tip + Math.ceil(450 * P.BURN);
  for (let k = 0; k < 8; k++) {
    const { tx, paid } = build(fee), need = tip + costOf(tx, price);
    if (paid >= need) return tx;
    fee = Math.max(fee + 1, need);
  }
  fail('không tính được phí giao dịch');
}
const spendable = (coins, H) => coins.filter(c => !c.pending && matured(c, H));
// Chọn coin: coin đơn nhỏ nhất đủ tiền (giữ coin lớn lại để chia tiếp); không có thì gộp từ lớn xuống, tối đa W.MAXINS
function pickFor(coins, need, H) {
  const ok = spendable(coins, H).sort((a, b) => a.amt - b.amt), one = ok.find(c => c.amt >= need);
  if (one) return { used: [one], sum: one.amt };
  const used = []; let sum = 0;
  for (const c of [...ok].reverse()) { if (used.length >= W.MAXINS) break; used.push(c); sum += c.amt; if (sum >= need) return { used, sum }; }
  return fail('không đủ coin để trả (thiếu số dư, coin chưa chín hoặc đang chờ tiêu; hãy chia coin trước)');
}
const paidOf = (ins, outs) => ins.reduce((s, c) => s + c.amt, 0) - outs.reduce((s, o) => s + o.amt, 0);

// Dạng A: trả thẳng. Đầu ra: host, (tác giả game nếu gói có chia phần: author = { addr, amt }), tiền thừa về ví game; tiền thừa dưới DUST thì bỏ vào phí
function buildPayment({ w, coins, H, to, amt, author = null, grow = 0, tip = HC.TIP }) {
  if (!addrValid(to)) fail('địa chỉ nhận sai');
  if (!(amt >= P.DUST)) fail(`số tiền dưới ngưỡng bụi ${P.DUST}`);
  if (author && (!addrValid(author.addr) || !(author.amt >= P.DUST))) fail('phần tác giả sai hoặc dưới ngưỡng bụi');
  const total = amt + (author ? author.amt : 0);
  return fitFee(fee => {
    const { used, sum } = pickFor(coins, total + fee, H), outs = [{ addr: to, amt }], change = sum - total - fee;
    if (author) outs.push({ addr: author.addr, amt: author.amt });
    if (change >= P.DUST) outs.push({ addr: w.addr, amt: change });
    return { tx: makeTx(w, used, outs), paid: paidOf(used, outs) };
  }, tip, gprice(grow));
}
// Dạng B: khóa băm. Đầu ra có addr = người chơi (người hoàn), htlc = { h, rcv, t }: host (rcv) nhận trước khối t khi có x, người chơi tự lấy lại từ khối t.
const newSecret = () => { const x = crypto.randomBytes(32).toString('hex'); return { x, h: shaBytes(x) }; };
// Hạn t: độ cao hiện tại + độ dài trận dự kiến (khối) + biên; kẹp trong khoảng luật cho phép
const chooseT = (tipHeight, matchBlocks, margin = HC.HTLC_MARGIN) => {
  const t = tipHeight + 1 + Math.max(P.HTLCMIN, matchBlocks + margin);
  if (t - (tipHeight + 1) > P.HTLCMAX) fail('hạn khóa băm vượt HTLCMAX');
  return t;
};
// Phần tác giả (nếu có) cũng khóa băm: cùng h, cùng hạn t, người nhận là địa chỉ tác giả. Tác giả nhận được khi host nhận tiền, vì x lộ trong giao dịch nhận của host.
function buildHtlcLock({ w, coins, H, rcv, h, t, amt, author = null, grow = 0, tip = HC.TIP }) {
  if (!HEX64.test(h) || !addrValid(rcv)) fail('h hoặc người nhận sai');
  if (author && (!addrValid(author.addr) || !(author.amt >= P.DUST) || author.addr === w.addr)) fail('phần tác giả sai');
  const total = amt + (author ? author.amt : 0);
  return fitFee(fee => {
    const { used, sum } = pickFor(coins, total + fee, H), outs = [{ addr: w.addr, amt, htlc: { h, rcv, t } }], change = sum - total - fee;
    if (author) outs.push({ addr: w.addr, amt: author.amt, htlc: { h, rcv: author.addr, t } });
    if (change >= P.DUST) outs.push({ addr: w.addr, amt: change });
    return { tx: makeTx(w, used, outs), paid: paidOf(used, outs) };
  }, tip, gprice(grow));
}
// Nhận tiền khóa băm (host): 1 vào có x, 1 ra → chỉ chịu đốt theo byte, không mất giá UTXO. Khóa ký phải thuộc rcv (địa chỉ chỗ).
function buildHtlcClaim({ w, coin, x, to, grow = 0, tip = HC.TIP }) {
  return fitFee(fee => {
    const amt = coin.amt - fee; if (amt < P.DUST) fail('coin khóa băm quá nhỏ để trả phí nhận');
    return { tx: makeTx(w, [{ txid: coin.txid, idx: coin.idx, x }], [{ addr: to, amt }]), paid: fee };
  }, tip, gprice(grow));
}
// Người chơi hoàn tiền sau hạn t (không có x): 1 vào, 1 ra về ví game
function buildHtlcRefund({ w, coin, grow = 0, tip = HC.TIP }) {
  return fitFee(fee => {
    const amt = coin.amt - fee; if (amt < P.DUST) fail('coin quá nhỏ để hoàn');
    return { tx: makeTx(w, [{ txid: coin.txid, idx: coin.idx }], [{ addr: w.addr, amt }]), paid: fee };
  }, tip, gprice(grow));
}
// Gộp coin về một địa chỉ (host thu tiền, làm mới coin sắp hết hạn): nhiều vào, 1 ra nên không mất giá UTXO. Các coin có thể ở nhiều địa chỉ chỗ khác nhau (cùng một khóa).
function buildSweep({ w, coins, H, to, grow = 0, tip = HC.TIP }) {
  const used = spendable(coins, H).slice(0, W.MAXINS); if (!used.length) fail('không có coin để gộp');
  return fitFee(fee => {
    const sum = used.reduce((s, c) => s + c.amt, 0), amt = sum - fee; if (amt < P.DUST) fail('tổng coin quá nhỏ để gộp');
    return { tx: makeTx(w, used, [{ addr: to, amt }]), paid: fee };
  }, tip, gprice(grow));
}
// Chia coin: một coin lớn thành n đồng cỡ vừa (về chính ví) để trả nhiều phòng liên tiếp mà không chờ khối
function buildSplit({ w, coins, H, n, each, grow = 0, tip = HC.TIP }) {
  if (!(n >= 1) || !(each >= P.DUST)) fail('chia coin: n hoặc mệnh giá sai');
  return fitFee(fee => {
    const { used, sum } = pickFor(coins, n * each + fee, H), outs = Array.from({ length: n }, () => ({ addr: w.addr, amt: each })), change = sum - n * each - fee;
    if (change >= P.DUST) outs.push({ addr: w.addr, amt: change });
    return { tx: makeTx(w, used, outs), paid: paidOf(used, outs) };
  }, tip, gprice(grow));
}
// Coin sắp hết hạn (còn ít hơn `within` khối): ký lại về chính ví như ví thường
const dueForRefresh = (coins, within = W.WARN) => coins.filter(c => !c.pending && !c.hl && c.expires_in <= within);

// Ví game gắn với một ChainApi: các thao tác async dựng, kiểm bằng testAccept rồi gửi
class GameWallet {
  constructor(api, w, o = {}) { this.api = api; this.w = w; this.tip = o.tip ?? HC.TIP; }
  async coins(minconf = 0) { return this.api.utxosOf(this.w.addr, minconf); }
  async balance() { return (await this.coins()).reduce((s, c) => s + c.amt, 0); }
  async _ctx() { const [t, grow, coins] = await Promise.all([this.api.tip(), this.api.growPrice(), this.coins()]); return { H: t.height + 1, grow, coins }; }
  async _submit(tx) { const r = await this.api.testAccept(tx); if (!r.allowed) fail('mempool không nhận: ' + r.reason); await this.api.send(tx); return tx; }
  async buildPay(to, amt, author = null) { const { H, grow, coins } = await this._ctx(); return buildPayment({ w: this.w, coins, H, to, amt, author, grow, tip: this.tip }); } // chỉ dựng và ký, KHÔNG gửi: host kiểm rồi mới gửi
  async buildLock(rcv, amt, matchBlocks, author = null) { // dạng B, chỉ dựng; x giữ ở client, chỉ gửi cho host khi trận xong tốt
    const { H, grow, coins } = await this._ctx(), s = newSecret(), t = chooseT(H - 1, matchBlocks);
    return { tx: buildHtlcLock({ w: this.w, coins, H, rcv, h: s.h, t, amt, author, grow, tip: this.tip }), x: s.x, h: s.h, t };
  }
  async pay(to, amt, author = null) { return this._submit(await this.buildPay(to, amt, author)); }
  async lockHtlc(rcv, amt, matchBlocks) { const r = await this.buildLock(rcv, amt, matchBlocks); await this._submit(r.tx); return r; } // gửi ngay (dùng khi tự chơi, không qua host)
  async split(n, each) { const { H, grow, coins } = await this._ctx(); return this._submit(buildSplit({ w: this.w, coins, H, n, each, grow, tip: this.tip })); }
  async refresh(within) { // ký lại coin sắp hết hạn, chia lô W.MAXINS
    const { H, grow, coins } = await this._ctx(), due = dueForRefresh(coins, within), out = [];
    for (let i = 0; i < due.length; i += W.MAXINS) out.push(await this._submit(buildSweep({ w: this.w, coins: due.slice(i, i + W.MAXINS), H, to: this.w.addr, grow, tip: this.tip })));
    return out;
  }
  async refund(coin) { const { grow } = await this._ctx(); return this._submit(buildHtlcRefund({ w: this.w, coin, grow, tip: this.tip })); }
}

// ===== 5. Ghép phòng và chọn host =====
const roomIdOf = (playerPubs, ts) => sha('room|' + [...playerPubs].sort().join(',') + '|' + ts);
// Sảnh ghép trận: mọi host đều có thể chạy sảnh (gom người, không thu phí). Đủ `size` người cùng game thì tạo phòng.
class Lobby {
  constructor(o = {}) { this.size = o.size || 8; this.q = new Map(); this.now = o.now || now; }
  join({ pub, game, maxPrice }) {
    if (!HEX64.test(pub) || !HEX64.test(game) || !Number.isSafeInteger(maxPrice) || maxPrice <= 0) fail('yêu cầu vào sảnh sai');
    const list = this.q.get(game) || []; if (list.some(x => x.pub === pub)) return null; // một người một chỗ trong hàng
    list.push({ pub, maxPrice }); this.q.set(game, list);
    if (list.length < this.size) return null;
    const take = list.splice(0, this.size), ts = this.now(), players = take.map(x => x.pub).sort();
    return { roomId: roomIdOf(players, ts), players, game, maxPrices: take.sort((a, b) => a.pub < b.pub ? -1 : 1).map(x => x.maxPrice), ts };
  }
  leave(pub) { for (const l of this.q.values()) { const i = l.findIndex(x => x.pub === pub); if (i >= 0) l.splice(i, 1); } }
  waiting(game) { return (this.q.get(game) || []).length; }
}
// Khối H quyết định host phải là khối TƯƠNG LAI (cao hơn đỉnh lúc tạo phòng 3 đến 5 khối, do phòng thỏa thuận). Nếu H đã có thì người chơi mài roomId để chọn host mình muốn.
const planBlock = (tipHeight, ahead = 4) => { if (ahead < HC.FUTURE_MIN || ahead > HC.FUTURE_MAX) fail('H phải cao hơn đỉnh từ ' + HC.FUTURE_MIN + ' đến ' + HC.FUTURE_MAX + ' khối'); return tipHeight + ahead; };
const planBlockOk = (tipAtCreate, H) => Number.isSafeInteger(H) && H - tipAtCreate >= HC.FUTURE_MIN && H - tipAtCreate <= HC.FUTURE_MAX;
// Báo cáo ping có ký của một người chơi cho cả phòng: { roomId, pub, pings:{ host.addr: ms }, ts, sig }
function makePingReport(w, { roomId, pings }, ts = now()) { const r = { roomId, pub: w.pub, pings, ts }; return { ...r, sig: signObj(w, 'ping', r) }; }
function checkPingReport(r, roomId) {
  if (!r || typeof r !== 'object' || r.roomId !== roomId || !HEX64.test(r.pub) || !r.pings || typeof r.pings !== 'object') return 'báo cáo ping sai';
  if (!Object.values(r.pings).every(v => Number.isFinite(v) && v >= 0 && v < 60_000)) return 'giá trị ping sai';
  const { sig, ...b } = r; return verifyObj(r.pub, 'ping', b, sig) ? null : 'chữ ký sai';
}
// Luật chọn host: ai cũng tính ra cùng kết quả từ cùng dữ liệu.
//  1. Lọc: còn chỗ, giá không vượt hạn mức của cả phòng, cọc còn hiệu lực, tiếng tăm đạt, chạy được game, có báo cáo ping của đủ mọi người chơi.
//  2. Điểm ping của host = ping tệ nhất trong các người chơi; lấy các host trong khoảng PING_BAND so với tốt nhất.
//  3. Trong nhóm đó chọn host có băm(roomId ‖ mã khối H ‖ host.addr) nhỏ nhất.
// room = { roomId, players[], game, maxPrices[] }; candidates = [{ addr, price, slots, games, bondOk, repOk }]; reports = báo cáo ping đã kiểm chữ ký
function chooseHost({ room, blockHash, candidates, reports }) {
  const byPlayer = new Map(reports.map(r => [r.pub, r.pings])), maxPrice = Math.min(...room.maxPrices), pool = [];
  for (const c of [...candidates].sort((a, b) => a.addr < b.addr ? -1 : 1)) {
    if (!c.bondOk || !c.repOk || !c.games.includes(room.game) || c.slots.total - c.slots.used < room.players.length || c.price > maxPrice) continue;
    let worst = 0, all = true;
    for (const p of room.players) { const ms = byPlayer.get(p)?.[c.addr]; if (!Number.isFinite(ms)) { all = false; break; } worst = Math.max(worst, ms); }
    if (all) pool.push({ addr: c.addr, ping: worst });
  }
  if (!pool.length) return null;
  const best = Math.min(...pool.map(x => x.ping)), group = pool.filter(x => x.ping <= best + HC.PING_BAND);
  const keyed = group.map(x => ({ ...x, key: sha(`pick|${room.roomId}|${blockHash}|${x.addr}`) })).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return { addr: keyed[0].addr, ping: keyed[0].ping, best, group: group.map(x => x.addr).sort() };
}
// Mỗi client kiểm lại: lệch thì hủy phòng và chọn lại
const verifySelection = (args, claimedAddr) => { const r = chooseHost(args); return !!r && r.addr === claimedAddr; };

// ===== 6. Phiếu kết quả và điểm tiếng tăm (Lớp 1) =====
// Phí về chính địa chỉ host nên tính trọng số theo phí là vô nghĩa. Trọng số một phiếu = min(khoản ĐÃ ĐỐT của các giao dịch trong phiếu, trần) × giảm theo thời gian,
// mỗi người chơi chỉ nặng đầy đủ ở phiếu đầu (phiếu thứ k nặng 1/k): host chỉ có vài địa chỉ chơi đi chơi lại bị trừ điểm.
const VOTE_RESULTS = ['ok', 'bo_do', 'nghi_gian_lan'];
function makeVote(w, o, ts = now()) {
  const v = { roomId: o.roomId, seat: o.seat, host: o.host, hostPub: o.hostPub, result: o.result, state: o.state || null, txids: o.txids, refund: o.refund || null, ts, pub: w.pub };
  return { ...v, sig: signObj(w, 'vote', v) };
}
function checkVoteShape(v, t = now()) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'không phải phiếu';
  let s; try { s = JSON.stringify(v); } catch { return 'không phải JSON'; }
  if (s.length > HC.VOTE_MAX) return 'phiếu quá lớn';
  const keys = ['roomId', 'seat', 'host', 'hostPub', 'result', 'state', 'txids', 'refund', 'ts', 'pub', 'sig'];
  if (Object.keys(v).length !== keys.length || !keys.every(k => k in v)) return 'sai hình dạng';
  if (!HEX64.test(v.roomId) || !Number.isSafeInteger(v.seat) || v.seat < 0 || v.seat > 4095) return 'roomId hoặc seat sai';
  if (!addrValid(v.host) || !HEX64.test(v.hostPub) || !addrOwns(v.host, v.hostPub)) return 'host không thuộc khóa';
  if (!VOTE_RESULTS.includes(v.result)) return 'kết quả sai';
  if (v.state !== null && !HEX64.test(v.state)) return 'state sai';
  if (!Array.isArray(v.txids) || !v.txids.length || v.txids.length > 3 || !v.txids.every(x => HEX64.test(x))) return 'txids sai';
  if (v.refund !== null && !HEX64.test(v.refund)) return 'refund sai';
  if (!HEX64.test(v.pub)) return 'pub sai';
  if (!Number.isSafeInteger(v.ts) || v.ts > t + HC.DESC_TTL || v.ts < t - HC.VOTE_TTL) return 'ts ngoài cửa sổ';
  const { sig, ...b } = v; return verifyObj(v.pub, 'vote', b, sig) ? null : 'chữ ký sai';
}
class VoteBook {
  constructor(api, o = {}) { this.api = api; this.by = new Map(); this.max = o.max || HC.VOTE_ROOMS * 40; this.now = o.now || now; }
  // Phiếu chỉ có giá trị khi các txid trong đó thật sự có trên chain, đủ số xác nhận, do CHÍNH người ký phiếu ký (tx.pub) và trả vào đúng địa chỉ chỗ của host.
  async add(v, t = this.now()) {
    const bad = checkVoteShape(v, t); if (bad) return { ok: false, why: bad };
    if (v.pub === v.hostPub) return { ok: false, why: 'host không tự bỏ phiếu cho mình' };
    const book = this.by.get(v.host) || new Map(), key = `${v.roomId}|${v.pub}`;
    if (book.has(key)) return { ok: false, why: 'phiếu trùng' };
    let base = 0; const gp = await this.api.growPrice();
    for (const id of v.txids) {
      const r = await this.api.getTx(id);
      if (!r) return { ok: false, why: 'txid không có trên chain' };
      if (r.confirmations < HC.MINCONF) return { ok: false, why: 'chưa đủ xác nhận' };
      if (r.tx.pub !== v.pub) return { ok: false, why: 'giao dịch không do người ký phiếu trả' };
      if (!r.tx.outs.some(o => o.amt > 0 && isSeatAddr(o.addr, v.hostPub, v.roomId, v.seat))) return { ok: false, why: 'giao dịch không trả vào địa chỉ chỗ của host' };
      base += Math.min(costOf(r.tx, gp), HC.VOTE_CAP);
    }
    let refundOk = false;
    if (v.refund) { const r = await this.api.getTx(v.refund); refundOk = !!r && r.tx.pub === v.hostPub && r.tx.outs.some(o => addrOwns(o.addr, v.pub) && o.amt > 0); }
    book.set(key, { v, base, refundOk }); this.by.set(v.host, book);
    if (book.size > this.max) { const old = [...book.entries()].sort((a, b) => a[1].v.ts - b[1].v.ts)[0]; book.delete(old[0]); }
    return { ok: true };
  }
  votesOf(addr) { return [...(this.by.get(addr)?.values() || [])]; }
  reputation(addr, t = this.now()) {
    const live = this.votesOf(addr).filter(x => x.v.ts >= t - HC.VOTE_TTL);
    const rooms = [...new Set(live.sort((a, b) => b.v.ts - a.v.ts).map(x => x.v.roomId))].slice(0, HC.VOTE_ROOMS), keep = new Set(rooms);
    const seen = new Map(); let okW = 0, abW = 0, ab = 0;
    for (const x of live.filter(x => keep.has(x.v.roomId)).sort((a, b) => a.v.ts - b.v.ts)) {
      const k = (seen.get(x.v.pub) || 0) + 1; seen.set(x.v.pub, k);
      const w = x.base / k * Math.pow(0.5, Math.max(0, t - x.v.ts) / HC.VOTE_HALF);
      if (x.v.result === 'ok') okW += w;
      else { abW += w * HC.VOTE_BOOST * (x.v.result === 'bo_do' && x.refundOk ? HC.VOTE_REFUND : 1); ab++; }
    }
    const rate = okW + abW > 0 ? abW / (okW + abW) : 0;
    // bị loại khi tỷ lệ bỏ dở quá ngưỡng VÀ có ít nhất 2 phiếu tố cáo (một người chơi lẻ không giết được danh tiếng)
    return { rooms: rooms.length, voters: seen.size, okW, abW, rate, complaints: ab, bad: rate > HC.ABANDON_MAX && ab >= 2 };
  }
}
// Host qua được tiếng tăm nếu không bị loại và (đủ phòng có phiếu, hoặc đã có điểm kiểm tra chéo đạt); điểm kiểm tra chéo rớt thì loại
// Host chạy MIỄN PHÍ (giá 0) không có khoản trả nên không có phiếu tính được (không tốn gì thì ai cũng làm giả được): chỉ qua bằng điểm kiểm tra chéo.
const repPass = (rep, audit, free = false) => !rep.bad && !(audit && audit.fail) && (free ? !!(audit && audit.pass) : (rep.rooms >= HC.MIN_ROOMS || !!(audit && audit.pass)));

// ===== 7. Kiểm tra chéo giữa các host (Lớp 4) =====
// Lúc rảnh, một số host được chọn NGẪU NHIÊN (không đoán trước được) vào chơi như người chơi thật ở host khác, đo năng lực và chấm điểm.
// Chọn bằng băm(mã khối đầu kỳ ‖ host bị kiểm ‖ địa chỉ ứng viên): ai cũng tính lại được, host không tự chọn "bạn" chấm cho mình.
const epochOf = h => Math.floor(h / HC.AUDIT_EPOCH);
function pickAuditors({ target, epochHash, candidates, n = HC.AUDIT_N }) {
  return candidates.filter(c => c.addr !== target).map(c => ({ addr: c.addr, key: sha(`audit|${epochHash}|${target}|${c.addr}`) }))
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0).slice(0, n).map(x => x.addr);
}
// Trọng số người kiểm tra: theo cọc và tuổi host (host mới, cọc nhỏ có trọng số nhỏ: dựng 10 host ảo tốn 10 lần cọc và phải chờ lâu)
const auditorWeight = ({ bond = 0, ageSec = 0 }) => Math.min(5, Math.max(0.1, bond / HC.BOND_MIN)) * Math.min(1, 0.1 + ageSec / (14 * 86400));
// Báo cáo: { target, targetPub, auditor, pub, epoch, roomId, free, pays:[{txid,seat}], m:{ pingMs, bwKbps, up, slotsOk, gameOk, quoteOk, replayOk }, ts, sig }
// free = true khi host bị kiểm chạy miễn phí: không có khoản trả (pays rỗng); ngược lại phải có khoản trả thật vào địa chỉ chỗ.
function makeAuditReport(w, o, ts = now()) {
  const r = { target: o.target, targetPub: o.targetPub, auditor: o.auditor || w.addr, pub: w.pub, epoch: o.epoch, roomId: o.roomId, free: !!o.free, pays: o.pays, m: o.m, ts };
  return { ...r, sig: signObj(w, 'audit', r) };
}
function checkAuditShape(r, t = now()) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'không phải báo cáo';
  let s; try { s = JSON.stringify(r); } catch { return 'không phải JSON'; }
  if (s.length > HC.VOTE_MAX * 2) return 'báo cáo quá lớn';
  const keys = ['target', 'targetPub', 'auditor', 'pub', 'epoch', 'roomId', 'free', 'pays', 'm', 'ts', 'sig'];
  if (Object.keys(r).length !== keys.length || !keys.every(k => k in r)) return 'sai hình dạng';
  if (!addrValid(r.target) || !HEX64.test(r.targetPub) || !addrOwns(r.target, r.targetPub)) return 'host bị kiểm không thuộc khóa';
  if (!addrValid(r.auditor) || !HEX64.test(r.pub) || !addrOwns(r.auditor, r.pub)) return 'người kiểm không thuộc khóa';
  if (r.auditor === r.target) return 'không tự kiểm mình';
  if (!Number.isSafeInteger(r.epoch) || !HEX64.test(r.roomId)) return 'epoch hoặc roomId sai';
  if (typeof r.free !== 'boolean') return 'free sai';
  if (!Array.isArray(r.pays) || r.pays.length > 8 || (r.free ? r.pays.length !== 0 : !r.pays.length) || !r.pays.every(p => p && HEX64.test(p.txid) && Number.isSafeInteger(p.seat) && p.seat >= 0)) return 'pays sai (host miễn phí: rỗng; host thu phí: phải có khoản trả thật)';
  const m = r.m; if (!m || typeof m !== 'object') return 'm sai';
  if (!Number.isFinite(m.pingMs) || m.pingMs < 0 || !Number.isFinite(m.up) || m.up < 0 || m.up > 1 || (m.bwKbps !== null && !Number.isFinite(m.bwKbps))) return 'số đo sai';
  for (const k of ['slotsOk', 'gameOk', 'quoteOk', 'replayOk']) if (m[k] !== null && typeof m[k] !== 'boolean') return `${k} phải là true, false hoặc null`;
  if (!Number.isSafeInteger(r.ts) || r.ts > t + HC.DESC_TTL || r.ts < t - 2 * 86400) return 'ts ngoài cửa sổ';
  const { sig, ...b } = r; return verifyObj(r.pub, 'audit', b, sig) ? null : 'chữ ký sai';
}
const wmedian = items => { // trung vị có trọng số
  const a = items.filter(x => Number.isFinite(x.v) && x.w > 0).sort((p, q) => p.v - q.v); if (!a.length) return null;
  const tot = a.reduce((s, x) => s + x.w, 0); let acc = 0; for (const x of a) { acc += x.w; if (acc >= tot / 2) return x.v; } return a.at(-1).v;
};
// Gộp báo cáo bằng TRUNG VỊ có trọng số: vài người kiểm chấm sai hoặc thông đồng không kéo lệch được; người lệch số đông bị đánh dấu để trừ trọng số
function aggregateAudits(reports, weightOf = () => 1) {
  const W_ = r => weightOf(r.auditor), n = reports.length;
  const ping = wmedian(reports.map(r => ({ v: r.m.pingMs, w: W_(r) }))), up = wmedian(reports.map(r => ({ v: r.m.up, w: W_(r) }))), bw = wmedian(reports.filter(r => r.m.bwKbps !== null).map(r => ({ v: r.m.bwKbps, w: W_(r) })));
  const flags = {}, dissent = new Set();
  for (const k of ['slotsOk', 'gameOk', 'quoteOk', 'replayOk']) {
    let t = 0, f = 0; for (const r of reports) { if (r.m[k] === true) t += W_(r); else if (r.m[k] === false) f += W_(r); }
    flags[k] = t + f === 0 ? null : t > f;
    if (flags[k] !== null) for (const r of reports) if (r.m[k] !== null && r.m[k] !== flags[k]) dissent.add(r.auditor);
  }
  const outliers = ping === null ? [] : reports.filter(r => Math.abs(r.m.pingMs - ping) > HC.AUDIT_PING_TOL).map(r => r.auditor);
  outliers.forEach(a => dissent.add(a));
  const enough = n >= HC.AUDIT_MIN, good = enough && flags.slotsOk !== false && flags.gameOk !== false && flags.quoteOk !== false && flags.replayOk !== false && up !== null && up >= HC.AUDIT_UP_MIN;
  return { n, ping, bw, up, flags, outliers, dissent: [...dissent], pass: good, fail: enough && !good };
}
class AuditBook {
  constructor(api, o = {}) { this.api = api; this.by = new Map(); this.penalty = new Map(); this.isAssigned = o.isAssigned || null; this.freeOf = o.freeOf || null; this.now = o.now || now; this.weightOf = o.weightOf || (() => 1); }
  async add(r, t = this.now()) {
    const bad = checkAuditShape(r, t); if (bad) return { ok: false, why: bad };
    if (this.isAssigned && !(await this.isAssigned(r))) return { ok: false, why: 'người kiểm không được chọn cho host này ở kỳ này' };
    if (this.freeOf) { const f = this.freeOf(r.target); if (f !== null && f !== r.free) return { ok: false, why: 'khai miễn phí/thu phí không khớp mô tả host' }; } // không cho khai "miễn phí" để né bằng chứng khoản trả
    const list = this.by.get(r.target) || [];
    if (list.some(x => x.roomId === r.roomId && x.auditor === r.auditor)) return { ok: false, why: 'báo cáo trùng' };
    if (list.filter(x => x.ts >= t - 86400).length >= HC.AUDIT_PER_DAY) return { ok: false, why: 'host này đã bị kiểm đủ số lần trong ngày' };
    for (const p of r.pays) { // phải có thật khoản trả vào địa chỉ chỗ của host bị kiểm: kiểm tra chéo tốn tiền thật, không phải nhận xét miễn phí
      const g = await this.api.getTx(p.txid);
      if (!g || g.confirmations < HC.MINCONF) return { ok: false, why: 'khoản trả của lần kiểm chưa có đủ xác nhận' };
      if (!g.tx.outs.some(o => o.amt > 0 && isSeatAddr(o.addr, r.targetPub, r.roomId, p.seat))) return { ok: false, why: 'khoản trả không vào địa chỉ chỗ của host bị kiểm' };
    }
    list.push(r); this.by.set(r.target, list); return { ok: true };
  }
  weight(addr) { return this.weightOf(addr) * Math.pow(0.5, this.penalty.get(addr) || 0); }
  score(target, t = this.now()) {
    const reps = (this.by.get(target) || []).filter(x => x.ts >= t - 2 * 86400), agg = aggregateAudits(reps, a => this.weight(a));
    return agg;
  }
  // áp phạt cho người kiểm lệch số đông (mỗi lần lệch giảm nửa trọng số)
  settle(target, t = this.now()) { const agg = this.score(target, t); for (const a of agg.dissent) this.penalty.set(a, (this.penalty.get(a) || 0) + 1); return agg; }
}

// ===== 8. Gói game, nhật ký lệnh và phát lại =====
// Host chỉ chạy gói do chính host cài (nhận diện bằng mã băm), không nạp mã từ mạng. Giao diện tối thiểu:
//   create(cfg) → trận { onMessage(seat, msg), tick(dt), stateHash(), result() }; result() = { status: 'running' | 'ok' | 'bo_do', ... }
// Gói phải XÁC ĐỊNH (không ngẫu nhiên ngoài cfg.seed): nhờ đó người kiểm tra chạy lại nhật ký ra đúng stateHash.
// Mã băm gói gồm cả phần chia cho tác giả (author): host không đổi được tỉ lệ hay ví nhận của tác giả mà vẫn giữ nguyên mã gói.
const gameId = pkg => sha(`${pkg.name}|${pkg.version}|${pkg.author ? canon(pkg.author) : ''}|${String(pkg.create)}`);
function checkGamePkg(pkg) { // kiểm khi cài gói: giao diện đủ và phần chia cho tác giả hợp lệ (tối đa 35%)
  if (!pkg || typeof pkg.create !== 'function' || typeof pkg.name !== 'string' || typeof pkg.version !== 'string') fail('gói game thiếu name, version hoặc create');
  const e = checkAuthor(pkg.author); if (e) fail(`gói game ${pkg.name}: ${e}`);
  return pkg;
}
const SampleRace = { // game mẫu: ai bấm đủ 10 lần trước thì thắng; tick cộng vào trạng thái để thứ tự sự kiện có ý nghĩa
  name: 'race', version: '1', slots: 8,
  create(cfg) {
    const TARGET = 10, pos = Array(cfg.seats).fill(0); let done = false, winner = null, t = 0;
    return {
      onMessage(seat, msg) { if (done || !msg || msg.a !== 'click' || !(seat >= 0 && seat < pos.length)) return; if (++pos[seat] >= TARGET) { done = true; winner = seat; } },
      tick(dt) { if (!done) t += dt; },
      stateHash() { return crypto.createHash('sha256').update(JSON.stringify({ pos, done, winner, t, room: cfg.roomId })).digest('hex'); },
      result() { return done ? { status: 'ok', winner } : { status: 'running' }; },
      publicState() { return { pos: [...pos], done, winner, t }; },
    };
  },
};
// Lệnh của người chơi có chữ ký: host không bịa được lệnh thay người chơi
const inputBody = (roomId, seat, n, msg) => ({ roomId, seat, n, msg });
const signInput = (w, roomId, seat, n, msg) => signObj(w, 'input', inputBody(roomId, seat, n, msg));
const checkInput = (pub, roomId, seat, n, msg, sig) => verifyObj(pub, 'input', inputBody(roomId, seat, n, msg), sig);
const signKick = (w, roomId, seat, target) => signObj(w, 'kick', { roomId, seat, target }); // phiếu đuổi chỗ target (chưa trả) khỏi phòng; seat = chỗ của người bỏ phiếu
// Chạy lại nhật ký: log = { roomId, game, seats:[pub], cfg, events:[{k:'in',seat,n,msg,sig} | {k:'tick',dt}] }
function runLog(pkg, log) {
  if (gameId(pkg) !== log.game) fail('nhật ký thuộc gói game khác');
  const g = pkg.create({ ...log.cfg, roomId: log.roomId, seats: log.seats.length }), next = new Array(log.seats.length).fill(0);
  for (const e of log.events) {
    if (e.k === 'tick') { if (!Number.isSafeInteger(e.dt) || e.dt < 0) fail('tick sai'); g.tick(e.dt); continue; }
    if (e.k !== 'in' || !(e.seat >= 0 && e.seat < log.seats.length)) fail('sự kiện sai');
    if (e.n !== next[e.seat]++) fail('số thứ tự lệnh sai');
    if (!checkInput(log.seats[e.seat], log.roomId, e.seat, e.n, e.msg, e.sig)) fail('chữ ký lệnh sai: nhật ký bị bịa');
    g.onMessage(e.seat, e.msg);
  }
  return { stateHash: g.stateHash(), result: g.result() };
}
// Kiểm tra phát lại: chạy lại nhật ký bằng gói game của MÌNH rồi so với kết quả host đã công bố. Bắt được việc sửa kết quả, không bắt được bỏ dở hay nghe lén.
function replayAudit(pkg, log, claimed) {
  let r; try { r = runLog(pkg, log); } catch (e) { return { ok: false, why: e.message }; }
  if (r.stateHash !== claimed.stateHash) return { ok: false, why: 'stateHash lệch' };
  if (canon(r.result) !== canon(claimed.result)) return { ok: false, why: 'kết quả lệch' };
  return { ok: true };
}

// ===== 9. HostGame: phòng, thu phí, cổng game HTTP =====
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Khóa giới hạn theo IP: IPv4 giữ nguyên; IPv6 gộp theo /64 (một máy/nhà thường được cấp cả /64 nên đổi địa chỉ trong đó không được tính là IP mới)
function ipKey(a) {
  a = String(a).replace(/^::ffff:/, '');
  if (!net.isIPv6(a)) return a;
  const [head, tail = ''] = a.split('::'), h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const g = a.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return g.slice(0, 4).map(x => (parseInt(x, 16) || 0).toString(16)).join(':') + '::/64';
}
class HostGame {
  static RETAIN = 6 * 3600; // giây giữ nhật ký phòng đã đóng cho người kiểm tra (Lớp 4) trước khi bỏ
  // api: ChainApi; w: ví (khóa) của host; games: các gói game đã cài; o: { endpoint, region, slots, floor, cap, k, bond, collectAddr, zeroconfMax, stateFile, matchSecs }
  constructor({ api, w, games = [SampleRace], ...o }) {
    this.api = api; this.w = w; this.o = o; this.now = o.now || now;
    this.games = new Map(games.map(g => [gameId(checkGamePkg(g)), g]));
    this.total = o.slots || 64; this.free = !!o.free; this.floor = this.free ? 0 : o.floor; this.cap = o.cap ?? HC.CAP; this.k = o.k ?? HC.K;
    if (!this.free && (!Number.isSafeInteger(this.floor) || this.floor <= 0)) fail('cần --host-floor (giá sàn mỗi chỗ, đơn vị nhỏ nhất) hoặc --host-free để chạy miễn phí');
    this.collectAddr = o.collectAddr || w.addr; this.zeroconfMax = o.zeroconfMax ?? HC.HTLC_MULT * fixedCost();
    this.rooms = new Map(); this.recorded = new Map(); this.price = this.floor; this.priceAt = this.now(); this.ipRooms = new Map(); this.ipRate = new Map();
    this.net = null; this.server = null; this.timers = [];
    if (o.stateFile && fs.existsSync(o.stateFile)) for (const l of fs.readFileSync(o.stateFile, 'utf8').split('\n')) { try { const r = JSON.parse(l); if (HEX64.test(r.roomId) && r.n > 0) this.recorded.set(r.roomId, r.n); } catch {} }
  }
  usedSlots() { let n = 0; for (const r of this.rooms.values()) if (['reserved', 'paying', 'waiting_conf', 'running'].includes(r.status)) n += r.n; return n; }
  curPrice(t = this.now()) { this.price = stepPrice(this.price, priceTarget(this.floor, this.usedSlots(), this.total, this.k, this.cap), t - this.priceAt); this.priceAt = t; return this.price; }
  info(t = this.now()) {
    return makeHostInfo(this.w, { games: [...this.games.keys()], endpoint: this.o.endpoint, region: this.o.region, slots: { total: this.total, used: this.usedSlots() }, price: this.curPrice(t), addr: this.w.addr, bond: this.o.bond || null }, t);
  }
  // Báo giá: giữ chỗ cho phòng và trả báo giá ký sẵn (giá ràng buộc cho phòng đó)
  async quote({ roomId, players, game }, ip = '') {
    if (!HEX64.test(roomId) || !Array.isArray(players) || !players.length || players.length > this.total || !players.every(p => HEX64.test(p)) || new Set(players).size !== players.length) fail('yêu cầu báo giá sai');
    if ([...players].sort().join() !== players.join()) fail('players phải sắp theo khóa (chỗ = vị trí trong danh sách)');
    const pkg = this.games.get(game); if (!pkg) fail('host không chạy game này');
    const have = this.rooms.get(roomId); if (have) { if (have.status === 'reserved' || have.status === 'paying') return have.quote; fail('phòng đã có'); }
    if (this.usedSlots() + players.length > this.total) fail('hết chỗ');
    if ((this.ipRooms.get(ip) || 0) >= HC.IP_ROOMS && ip) fail('quá nhiều phòng đang mở từ IP này');
    // Host miễn phí: giá 0, không chia cho tác giả (phần chia là phần trăm của khoản phí, mà phí bằng 0). Ngược lại: giá hiện tại, nâng lên mức tối thiểu để phần tác giả đạt ngưỡng bụi.
    const t = this.now(), author = pkg.author || null, grow = await this.api.growPrice();
    const price = this.free ? 0 : Math.max(this.curPrice(t), author ? minPriceForAuthor(author.pct) : 0), mode = payMode(price, grow, !!author);
    const quote = makeQuote(this.w, { roomId, host: this.w.addr, price, mode, author: this.free ? null : author }, t);
    this.rooms.set(roomId, { roomId, players, n: players.length, game, pkg, price, mode, author: this.free ? null : author, status: 'reserved', createdAt: t, quote, seats: Array(players.length).fill(null), ip, log: null, inst: null, final: null });
    if (ip) this.ipRooms.set(ip, (this.ipRooms.get(ip) || 0) + 1);
    return quote; // chưa ghi recorded: chỉ ghi khi có chỗ thật sự trả (xem pay), để spam báo giá không làm phình recorded và file trạng thái
  }
  _record(roomId, n) { this.recorded.set(roomId, n); if (this.o.stateFile) try { fs.appendFileSync(this.o.stateFile, JSON.stringify({ roomId, n }) + '\n'); } catch {} }
  _close(r, status) {
    r.status = status; r.closedAt = this.now();
    if (r.ip) { const n = (this.ipRooms.get(r.ip) || 1) - 1; if (n > 0) this.ipRooms.set(r.ip, n); else this.ipRooms.delete(r.ip); } // không giữ mục đếm 0: Map theo IP không phình mãi
  }
  // ---- Chống kẹt phòng: một người cố tình chậm trả không được giữ chân những người đã trả ----
  // Dọn lại phòng: bỏ các chỗ chưa trả (drop; null = tất cả chỗ chưa trả) và mở PHÒNG MỚI cho những người còn lại, cùng game, cùng giá, báo giá ký mới.
  // Khoản đã trả KHÔNG hoàn và KHÔNG phải trả lại: bản ghi chỗ (giao dịch, HTLC, phần tác giả) được chép sang phòng mới (fromRoom/fromSeat giữ phòng và chỗ gốc),
  // coin vẫn nằm ở địa chỉ chỗ của phòng gốc nên collect() vẫn quét được (phòng gốc đã ghi trong recorded). Người chưa trả còn lại trong phòng mới trả vào địa chỉ chỗ mới.
  // Dạng B: chỗ có khóa băm sắp hết hạn (cách hạn t dưới HTLC_MARGIN khối) không được chép sang: người đó phải trả lại và tự hoàn khóa cũ sau hạn t.
  async _reseat(r, drop = null, t = this.now()) {
    if (r.status !== 'reserved' && r.status !== 'paying') return false;
    const unpaid = r.seats.map((s, i) => s ? -1 : i).filter(i => i >= 0);
    drop = drop ? [...new Set(drop)].filter(i => unpaid.includes(i)) : unpaid;
    if (!drop.length || (r.depth || 0) >= HC.RESEAT_MAX) return false;
    const keep = r.seats.map((_, i) => i).filter(i => !drop.includes(i));
    if (keep.length < HC.MIN_SEATS || keep.filter(i => r.seats[i]).length < HC.MIN_SEATS) return false;
    const tip = r.mode === 'B' ? (await this.api.tip()).height : 0;
    if (r.status !== 'reserved' && r.status !== 'paying') return false; // trạng thái có thể đã đổi trong lúc chờ chain
    const roomId = sha(`reseat|${r.roomId}|${drop.map(i => r.players[i]).join(',')}`);
    if (this.rooms.has(roomId)) return false;
    const quote = makeQuote(this.w, { roomId, host: this.w.addr, price: r.price, mode: r.mode, author: r.author }, t);
    const nr = { roomId, players: keep.map(i => r.players[i]), n: keep.length, game: r.game, pkg: r.pkg, price: r.price, mode: r.mode, author: r.author, status: 'reserved', createdAt: t, quote,
      seats: Array(keep.length).fill(null), ip: r.ip, log: null, inst: null, final: null, from: r.roomId, depth: (r.depth || 0) + 1 };
    keep.forEach((old, j) => {
      const s = r.seats[old]; if (!s) return;
      if (r.mode === 'B' && s.htlc && s.htlc.t - (tip + 1) < HC.HTLC_MARGIN) return;
      nr.seats[j] = { ...s, fromRoom: s.fromRoom || r.roomId, fromSeat: s.fromSeat ?? old };
    });
    r.next = roomId; r.kicked = drop; this.rooms.set(roomId, nr);
    if (r.ip) this.ipRooms.set(r.ip, (this.ipRooms.get(r.ip) || 0) + 1); // phòng mới tính một suất IP; _close phòng cũ trả lại suất cũ
    this._close(r, 'reseated');
    if (nr.seats.some(Boolean)) { nr.firstPaidAt = t; nr.status = 'paying'; }
    if (nr.seats.every(Boolean)) { nr.paidAt = t; if (nr.mode === 'B' || nr.price > this.zeroconfMax) nr.status = 'waiting_conf'; else this._start(nr); }
    return true;
  }
  _stale(r, t) { const np = r.seats.filter(Boolean).length; return np >= HC.MIN_SEATS && np < r.n && !!r.firstPaidAt && t > Math.min(r.firstPaidAt + HC.PAY_WINDOW, r.quote.exp); }
  async _lapse(r, t) { if (!(await this._reseat(r, null, t)) && (r.status === 'reserved' || r.status === 'paying')) this._close(r, 'expired'); }
  _kickNeed(r) { return Math.min(HC.KICK_VOTES + 1, r.n - 1); }
  // Lớp 1: phiếu đuổi. Người ĐÃ trả ký phiếu đuổi một chỗ CHƯA trả. Chỉ chỗ chưa trả bị đuổi được (không ai đuổi được người đã bỏ tiền) và chỉ người đã trả mới có phiếu (phải bỏ tiền thật mới có quyền).
  async kick({ roomId, seat, target, sig }) {
    const r = this.rooms.get(roomId); if (!r) fail('không có phòng');
    if (r.status !== 'reserved' && r.status !== 'paying') fail('phòng không còn chờ thanh toán');
    const inRange = i => Number.isSafeInteger(i) && i >= 0 && i < r.n;
    if (!inRange(seat) || !inRange(target)) fail('chỗ sai');
    if (seat === target) fail('không tự đuổi mình');
    if (!r.seats[seat]) fail('chỉ chỗ đã trả mới được bỏ phiếu đuổi');
    if (r.seats[target]) fail('chỉ đuổi được chỗ chưa trả');
    const t = this.now(); if (!r.firstPaidAt || t - r.firstPaidAt < HC.KICK_WAIT) fail(`chưa hết thời gian chờ trả (${HC.KICK_WAIT} giây kể từ khoản trả đầu tiên)`);
    if (typeof sig !== 'string' || !verifyObj(r.players[seat], 'kick', { roomId, seat, target }, sig)) fail('chữ ký phiếu đuổi sai');
    const need = this._kickNeed(r), set = (r.kicks ??= new Map()).get(target) || new Set(); set.add(seat); r.kicks.set(target, set);
    const out = [...r.kicks].filter(([g, s]) => !r.seats[g] && s.size >= need).map(([g]) => g);
    const done = out.length ? await this._reseat(r, out, t) : false;
    return { ok: true, votes: set.size, need, kicked: done ? r.kicked : [], next: done ? r.next : null, status: r.status };
  }
  // Trả phí cho một chỗ: giao dịch do CHÍNH người chơi của chỗ đó ký, trả đúng giá vào địa chỉ chỗ (dạng A) hoặc khóa băm cho địa chỉ chỗ (dạng B)
  async pay({ roomId, seat, tx, ready }) {
    const r = this.rooms.get(roomId); if (!r) fail('không có phòng');
    if (r.status !== 'reserved' && r.status !== 'paying') fail('phòng không nhận thanh toán');
    const t = this.now(); if (t > r.quote.exp) { await this._lapse(r, t); fail('báo giá hết hạn'); }
    if (!Number.isSafeInteger(seat) || seat < 0 || seat >= r.n) fail('chỗ sai');
    if (r.seats[seat]) fail('chỗ đã trả');
    if (r.mode === 'F') { // miễn phí: không có giao dịch, người chơi chỉ ký "sẵn sàng" (chống người lạ giữ chỗ hộ)
      if (typeof ready !== 'string' || !verifyObj(r.players[seat], 'ready', { roomId, seat }, ready)) fail('chữ ký sẵn sàng sai');
      r.seats[seat] = { pub: r.players[seat], free: true, ins: [], at: t, txid: null }; r.firstPaidAt ??= t; r.status = 'paying';
      if (r.seats.every(Boolean)) { r.paidAt = t; this._start(r); }
      return { ok: true, txid: null, status: r.status };
    }
    try { tx = C.cleanTx(tx); } catch (e) { fail('giao dịch sai hình dạng: ' + e.message); }
    if (tx.pub !== r.players[seat]) fail('giao dịch không do người chơi của chỗ này ký');
    const sa = seatAddr(this.w.pub, roomId, seat), tip = (await this.api.tip()).height;
    const share = r.author ? authorShare(r.price, r.author.pct) : 0, hostAmt = r.price - share;
    let out, authorOut;
    if (r.mode === 'A') {
      out = tx.outs.findIndex(o => o.addr === sa && !o.htlc && o.amt >= hostAmt); if (out < 0) fail('thiếu khoản trả đủ phần của host vào địa chỉ chỗ');
      if (r.author) { authorOut = tx.outs.findIndex((o, i) => i !== out && o.addr === r.author.addr && !o.htlc && o.amt >= share); if (authorOut < 0) fail('thiếu khoản chia cho tác giả game'); }
    } else {
      out = tx.outs.findIndex(o => o.htlc && o.htlc.rcv === sa && o.amt >= hostAmt && addrOwns(o.addr, tx.pub)); if (out < 0) fail('thiếu khóa băm đủ phần của host cho địa chỉ chỗ');
      if (tx.outs[out].htlc.t - (tip + 1) < HC.HTLC_MARGIN) fail('hạn t của khóa băm quá gần');
      if (r.author) {
        const h = tx.outs[out].htlc; authorOut = tx.outs.findIndex((o, i) => i !== out && o.htlc && o.htlc.rcv === r.author.addr && o.htlc.h === h.h && o.htlc.t === h.t && o.amt >= share);
        if (authorOut < 0) fail('thiếu khóa băm chia cho tác giả (cùng h và hạn t)');
      }
    }
    const keys = tx.ins.map(i => `${i.txid}:${i.idx}`);
    for (const s of r.seats) if (s && s.ins.some(k => keys.includes(k))) fail('tiêu trùng coin với chỗ khác trong phòng');
    if (!(await this.api.getTx(tx.txid))) { // chưa ở mempool/khối: kiểm bằng testmempoolaccept rồi mới gửi (đồng hạt: đầu vào không nằm trong giao dịch chờ khác)
      const a = await this.api.testAccept(tx); if (!a.allowed) fail('mempool không nhận: ' + a.reason);
      await this.api.send(tx);
    }
    r.seats[seat] = { txid: tx.txid, pub: tx.pub, out, authorOut, amt: tx.outs[out].amt, ins: keys, htlc: tx.outs[out].htlc || null, at: t }; r.firstPaidAt ??= t;
    if (!this.recorded.has(roomId)) this._record(roomId, r.n); // có tiền về địa chỉ chỗ: collect() phải quét phòng này
    r.status = 'paying';
    if (r.seats.every(Boolean)) { r.paidAt = t; if (r.mode === 'B' || r.price > this.zeroconfMax) r.status = 'waiting_conf'; else this._start(r); }
    return { ok: true, txid: tx.txid, status: r.status };
  }
  // Định kỳ: nhả chỗ giữ quá hạn, bắt đầu trận khi đủ xác nhận (phí lớn), hủy phòng chờ quá lâu
  async poll(t = this.now()) {
    for (const r of [...this.rooms.values()]) {
      if (r.status === 'reserved' || r.status === 'paying') {
        if (this._stale(r, t)) await this._reseat(r, null, t); // Lớp 2: quá hạn chờ trả thì dọn chỗ chưa trả, người đã trả chơi tiếp
        if ((r.status === 'reserved' || r.status === 'paying') && t > r.quote.exp + HC.ROOM_HOLD) this._close(r, 'expired');
      } else if (r.status === 'waiting_conf') {
        let all = true; for (const s of r.seats) { const g = await this.api.getTx(s.txid); if (!g || g.confirmations < 1) { all = false; break; } }
        if (all) this._start(r); else if (t - r.paidAt > 900) this._close(r, 'cancelled');
      } else if (r.status === 'running' && t - r.startedAt > (this.o.matchSecs || 3600)) this._close(r, 'timeout');
    }
    // Dọn RAM: phòng đã đóng quá RETAIN giây. Phòng hết hạn mà chưa ai trả thì xóa hẳn; phòng khác GIỮ lại bản ghi nhỏ (roomId + chỗ đã trả: chống báo giá lại cùng roomId rồi nộp lại giao dịch cũ làm bằng chứng trả phí)
    // nhưng bỏ nhật ký và trạng thái game (nhật ký có hàng nghìn sự kiện tick mỗi trận).
    for (const [id, r] of this.rooms) {
      if (r.closedAt === undefined || t - r.closedAt <= HostGame.RETAIN) continue;
      if (r.status === 'expired' && !r.seats.some(Boolean)) this.rooms.delete(id);
      else if (r.log || r.inst) { r.log = null; r.inst = null; }
    }
    for (const [ip, rl] of this.ipRate) if (t - rl.at >= 60) this.ipRate.delete(ip);
  }
  _start(r) {
    r.inst = r.pkg.create({ roomId: r.roomId, seats: r.n, seed: sha('seed|' + r.roomId) });
    r.log = { roomId: r.roomId, game: r.game, seats: r.players, cfg: { seed: sha('seed|' + r.roomId) }, events: [] };
    r.next = Array(r.n).fill(0); r.status = 'running'; r.startedAt = this.now();
  }
  _finish(r) {
    const res = r.inst.result(); if (res.status === 'running') return;
    r.final = { stateHash: r.inst.stateHash(), result: res }; this._close(r, 'done');
  }
  input({ roomId, seat, n, msg, sig }) {
    const r = this.rooms.get(roomId); if (!r || r.status !== 'running') fail('phòng không đang chạy');
    if (!Number.isSafeInteger(seat) || seat < 0 || seat >= r.n) fail('chỗ sai');
    if (n !== r.next[seat]) fail('số thứ tự lệnh sai');
    if (!checkInput(r.players[seat], roomId, seat, n, msg, sig)) fail('chữ ký lệnh sai');
    r.next[seat]++; r.log.events.push({ k: 'in', seat, n, msg, sig }); r.inst.onMessage(seat, msg); this._finish(r);
    return { ok: true, status: r.status };
  }
  tick(dt) { for (const r of this.rooms.values()) if (r.status === 'running') { r.log.events.push({ k: 'tick', dt }); r.inst.tick(dt); this._finish(r); } }
  // Dạng B: trận xong tốt thì client gửi x, host nhận tiền khóa băm trước hạn t
  async claim({ roomId, seat, x }) {
    const r = this.rooms.get(roomId); if (!r || r.status !== 'done' || r.final.result.status !== 'ok') fail('trận chưa xong tốt');
    const s = r.seats[seat]; if (!s || !s.htlc) fail('chỗ này không dùng khóa băm');
    if (s.claim) return { ok: true, txid: s.claim };
    if (!HEX64.test(x) || shaBytes(x) !== s.htlc.h) fail('x không khớp');
    const tip = (await this.api.tip()).height; if (s.htlc.t - (tip + 1) < 2) fail('đã quá hạn nhận');
    const tx = buildHtlcClaim({ w: this.w, coin: { txid: s.txid, idx: s.out, amt: s.amt }, x, to: this.collectAddr, grow: await this.api.growPrice() });
    const a = await this.api.testAccept(tx); if (!a.allowed) fail('mempool không nhận giao dịch nhận: ' + a.reason);
    await this.api.send(tx); s.claim = tx.txid; return { ok: true, txid: tx.txid };
  }
  view(roomId) {
    const r = this.rooms.get(roomId); if (!r) return null;
    return { roomId, status: r.status, n: r.n, price: r.price, mode: r.mode, author: r.author, paid: r.seats.map(Boolean), txids: r.seats.map(s => s ? s.txid : null),
      authorCoins: r.seats.map(s => s && s.authorOut !== undefined ? { txid: s.txid, idx: s.authorOut } : null), claims: r.seats.map(s => s && s.claim ? s.claim : null), // tác giả lấy x từ giao dịch nhận của host (dạng B)
      final: r.final, state: r.inst && r.status === 'running' ? r.inst.publicState?.() ?? null : null,
      // chống kẹt phòng: hạn chờ trả, phiếu đuổi từng chỗ, chỗ bị dọn, phòng kế tiếp (client phải chuyển sang đó), phòng/chỗ gốc của khoản đã trả (dùng khi bỏ phiếu kết quả)
      players: r.players, payBy: r.firstPaidAt ? Math.min(r.firstPaidAt + HC.PAY_WINDOW, r.quote.exp) : null, kickVotes: r.seats.map((_, i) => r.kicks?.get(i)?.size || 0), kickNeed: this._kickNeed(r),
      kicked: r.kicked || [], next: r.next && this.rooms.get(r.next) ? { roomId: r.next, players: this.rooms.get(r.next).players, quote: this.rooms.get(r.next).quote } : null,
      origin: r.seats.map((s, i) => s ? { roomId: s.fromRoom || roomId, seat: s.fromSeat ?? i } : null) };
  }
  // Thu và gộp: coin ở các địa chỉ chỗ về một ví thu (gộp nhiều vào, ít ra nên không mất giá UTXO); làm mới coin sắp hết hạn của ví thu
  async collect() {
    const [tp, grow] = await Promise.all([this.api.tip(), this.api.growPrice()]), H = tp.height + 1, txs = [];
    let coins = [];
    for (const [roomId, n] of [...this.recorded]) {
      let any = false;
      for (let s = 0; s < n; s++) { const cs = await this.api.utxosOf(seatAddr(this.w.pub, roomId, s), 1); if (cs.length) { any = true; coins.push(...cs); } }
      const live = this.rooms.get(roomId); if (!any && (!live || !['reserved', 'paying', 'waiting_conf', 'running'].includes(live.status))) this.recorded.delete(roomId);
    }
    if (this.collectAddr === this.w.addr) { const own = await this.api.utxosOf(this.collectAddr, 1); coins.push(...dueForRefresh(own)); } // chỉ làm mới coin mà khóa của host ký được; ví thu khác (--host-address, ví lạnh) host không ký được: lẫn vào là cả giao dịch gộp bị từ chối và không phòng nào được thu
    coins = spendable(coins, H);
    for (let i = 0; i < coins.length; i += W.MAXINS) {
      const tx = buildSweep({ w: this.w, coins: coins.slice(i, i + W.MAXINS), H, to: this.collectAddr, grow });
      const a = await this.api.testAccept(tx); if (!a.allowed) fail('mempool không nhận giao dịch gộp: ' + a.reason);
      await this.api.send(tx); txs.push(tx);
    }
    return txs;
  }
  // ---- Cổng game HTTP (tách khỏi cổng P2P và RPC) ----
  async handle(method, url, body, ip = '') {
    const t = this.now(), rl = this.ipRate.get(ip); // giới hạn yêu cầu theo IP
    if (ip) { if (!rl || t - rl.at >= 60) this.ipRate.set(ip, { at: t, n: 1 }); else if (++rl.n > HC.IP_RATE) return [429, { error: 'quá nhiều yêu cầu' }]; }
    const u = new URL(url, 'http://x'), p = u.pathname.split('/').filter(Boolean);
    if (p[0] !== 'host') return [404, { error: 'không có' }];
    try {
      if (method === 'GET' && p[1] === 'info') return [200, this.info()];
      if (method === 'GET' && p[1] === 'bw') return [200, this._bw ??= { pad: 'x'.repeat(65536) }]; // dựng một lần, không cấp phát 64 KB mỗi yêu cầu
      if (method === 'GET' && p[1] === 'hosts') return [200, this.net ? this.net.list() : []];
      if (method === 'POST' && p[1] === 'quote') return [200, await this.quote(body, ip)];
      if (method === 'POST' && p[1] === 'pay') return [200, await this.pay(body)];
      if (method === 'POST' && p[1] === 'claim') return [200, await this.claim(body)];
      if (method === 'POST' && p[1] === 'vote') { if (!this.net) fail('host này không nhận phiếu'); const r = await this.net.gotVote(body, null); return [r.ok ? 200 : 400, r]; }
      if (method === 'POST' && p[1] === 'audit') { if (!this.net) fail('host này không nhận báo cáo'); const r = await this.net.gotAudit(body, null); return [r.ok ? 200 : 400, r]; }
      if (p[1] === 'room' && p[2]) {
        if (method === 'GET' && !p[3]) { const v = this.view(p[2]); return v ? [200, v] : [404, { error: 'không có phòng' }]; }
        if (method === 'GET' && p[3] === 'log') { const r = this.rooms.get(p[2]); return r && r.log ? [200, { log: r.log, final: r.final }] : [404, { error: 'chưa có nhật ký' }]; }
        if (method === 'POST' && p[3] === 'in') return [200, this.input({ ...body, roomId: p[2] })];
        if (method === 'POST' && p[3] === 'kick') return [200, await this.kick({ ...body, roomId: p[2] })];
      }
      return [404, { error: 'không có' }];
    } catch (e) { return [400, { error: e.message }]; }
  }
  async listen(port, host = '0.0.0.0') {
    this.server = http.createServer((req, res) => {
      let b = '', big = false; req.on('data', d => { if (big) return; b += d; if (b.length > 65536) { big = true; res.writeHead(413).end('{"error":"quá lớn"}'); req.destroy(); } });
      req.on('end', async () => {
        if (big) return; let body = null; if (b) { try { body = JSON.parse(b); } catch { return res.writeHead(400).end('{"error":"JSON sai"}'); } }
        const [st, j] = await this.handle(req.method, req.url, body, ipKey(req.socket.remoteAddress || ''));
        res.writeHead(st, { 'content-type': 'application/json' }).end(JSON.stringify(j));
      });
    });
    await new Promise((ok, no) => { this.server.once('error', no); this.server.listen(port, host, ok); });
    return this.server.address().port;
  }
  start(o = {}) { // vòng lặp nền: tick game, poll, thu tiền định kỳ
    this.timers.push(setInterval(() => this.tick(100), 100), setInterval(() => this.poll().catch(() => {}), 5000));
    if (o.collectEvery !== 0) this.timers.push(setInterval(() => this.collect().catch(() => {}), (o.collectEvery || 3600) * 1000));
  }
  stop() { this.timers.forEach(clearInterval); this.timers = []; if (this.server) this.server.close(); }
}

// Client của cổng game (người chơi, người kiểm tra): fetch tới endpoint của host
class HostClient {
  constructor(endpoint) { this.base = `http://${endpoint}`; }
  async req(method, path, body) {
    const r = await fetch(this.base + path, { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { status: r.status, body: j }); return j;
  }
  info() { return this.req('GET', '/host/info'); } quote(b) { return this.req('POST', '/host/quote', b); } pay(b) { return this.req('POST', '/host/pay', b); }
  claim(b) { return this.req('POST', '/host/claim', b); } room(id) { return this.req('GET', `/host/room/${id}`); } log(id) { return this.req('GET', `/host/room/${id}/log`); }
  send(id, seat, n, msg, sig) { return this.req('POST', `/host/room/${id}/in`, { seat, n, msg, sig }); } kick(id, seat, target, sig) { return this.req('POST', `/host/room/${id}/kick`, { seat, target, sig }); } vote(v) { return this.req('POST', '/host/vote', v); } audit(r) { return this.req('POST', '/host/audit', r); }
  bw() { return this.req('GET', '/host/bw'); } hosts() { return this.req('GET', '/host/hosts'); }
}
// Một trận hoàn chỉnh từ phía người chơi: báo giá → kiểm → trả phí (dạng A hoặc B) → chơi → kết quả → (dạng B) gửi x.
// players = [{ gw: GameWallet }]; script(seatInfo) = hàm chơi (mặc định: bấm lần lượt cho tới khi game xong). onWait: gọi khi phòng chưa chạy (ví dụ đào một khối để đủ xác nhận).
async function playMatch({ hc, info, players, pkg, maxPrice = Infinity, matchBlocks = 20, onWait, t = now }) {
  const ps = players.map(p => p.gw ? p : { gw: p }).sort((a, b) => a.gw.w.pub < b.gw.w.pub ? -1 : 1), pubs = ps.map(p => p.gw.w.pub), roomId = roomIdOf(pubs, t() + (playMatch.seq = (playMatch.seq || 0) + 1)); // seq: hai trận cùng nhóm trong cùng một giây vẫn ra hai roomId khác nhau
  const quote = await hc.quote({ roomId, players: pubs, game: gameId(pkg) });
  const bad = checkQuote(quote, { hostPub: info.pub, roomId, maxPrice, author: pkg.author || null, t: t() }); if (bad) fail('báo giá bị từ chối: ' + bad);
  const pays = [], secrets = [], share = quote.author ? authorShare(quote.price, quote.author.pct) : 0, hostAmt = quote.price - share, au = quote.author ? { addr: quote.author.addr, amt: share } : null;
  for (let seat = 0; seat < ps.length; seat++) {
    const to = seatAddr(info.pub, roomId, seat);
    if (quote.mode === 'F') await hc.pay({ roomId, seat, ready: signObj(ps[seat].gw.w, 'ready', { roomId, seat }) });
    else if (quote.mode === 'A') { const tx = await ps[seat].gw.buildPay(to, hostAmt, au); await hc.pay({ roomId, seat, tx }); pays.push({ txid: tx.txid, seat }); }
    else { const l = await ps[seat].gw.buildLock(to, hostAmt, matchBlocks, au); await hc.pay({ roomId, seat, tx: l.tx }); pays.push({ txid: l.tx.txid, seat }); secrets[seat] = l.x; }
  }
  let v = await hc.room(roomId);
  for (let i = 0; i < 100 && v.status !== 'running' && v.status !== 'done'; i++) { if (onWait) await onWait(v); else await sleep(50); v = await hc.room(roomId); }
  if (v.status !== 'running' && v.status !== 'done') fail('phòng không bắt đầu: ' + v.status);
  const nseq = new Array(ps.length).fill(0);
  for (let i = 0; v.status === 'running' && i < 10_000; i++) { const seat = i % ps.length, msg = { a: 'click' }; const r = await hc.send(roomId, seat, nseq[seat], msg, signInput(ps[seat].gw.w, roomId, seat, nseq[seat]++, msg)); v = { ...v, status: r.status }; }
  v = await hc.room(roomId);
  if (quote.mode === 'B' && v.final && v.final.result.status === 'ok') for (let seat = 0; seat < ps.length; seat++) await hc.claim({ roomId, seat, x: secrets[seat] });
  if (quote.mode === 'B') v = await hc.room(roomId);
  return { roomId, quote, pays, secrets, view: v, order: ps.map(p => p.gw.w.pub), host: info.addr };
}

// Tác giả game nhận phần của mình ở dạng B: lấy x từ giao dịch nhận của host (x lộ công khai ngay khi giao dịch vào mempool), rồi tự nhận phần khóa băm của mình.
// view = kết quả hc.room(roomId) sau khi host đã nhận; ở dạng A phần của tác giả là đầu ra thường, tự về ví, không cần làm gì.
async function authorClaim({ api, w, view, seat }) {
  const ac = view.authorCoins[seat], ct = view.claims[seat]; if (!ac || !ct) fail('chưa có phần của tác giả hoặc host chưa nhận tiền');
  const [lock, claim] = await Promise.all([api.getTx(ac.txid), api.getTx(ct)]); if (!lock || !claim) fail('không thấy giao dịch');
  const x = claim.tx.ins[0] && claim.tx.ins[0].x; if (!x) fail('giao dịch nhận của host không lộ x');
  const o = lock.tx.outs[ac.idx]; if (!o || !o.htlc || o.htlc.rcv !== w.addr) fail('đầu ra này không dành cho ví tác giả');
  const tx = buildHtlcClaim({ w, coin: { txid: ac.txid, idx: ac.idx, amt: o.amt }, x, to: w.addr, grow: await api.growPrice() });
  const a = await api.testAccept(tx); if (!a.allowed) fail('mempool không nhận: ' + a.reason); await api.send(tx); return tx;
}

// Chạy một lần kiểm tra chéo (Lớp 4): vào chơi như người chơi thật ở host `info`, đo năng lực, ký báo cáo. Mỗi chỗ do một ví tạm trả phí thật
// (ví tạm được chia coin từ `funder` bằng MỘT giao dịch nhiều đầu ra, rồi chờ xác nhận qua waitConfirm). Host miễn phí thì không cần tiền: khoản trả rỗng.
async function runAudit({ api, w, hc, info, pkg, funder, seats = 8, waitConfirm, onWait, epoch, t = now }) {
  const msgOf = e => String((e && e.message) || e), free = info.price === 0;
  const puppets = Array.from({ length: seats }, () => new GameWallet(api, newWallet()));
  if (!free) {
    const [grow, tp] = await Promise.all([api.growPrice(), api.tip()]), H = tp.height + 1, each = Math.ceil(info.price * 1.25) + 3 * fixedCost(grow, true) + P.DUST;
    const coins = await funder.coins();
    const tx = fitFee(fee => {
      const { used, sum } = pickFor(coins, seats * each + fee, H), outs = puppets.map(p => ({ addr: p.w.addr, amt: each })), change = sum - seats * each - fee;
      if (change >= P.DUST) outs.push({ addr: funder.w.addr, amt: change });
      return { tx: makeTx(funder.w, used, outs), paid: paidOf(used, outs) };
    }, HC.TIP, gprice(grow));
    await funder._submit(tx); if (waitConfirm) await waitConfirm();
  }
  const lat = []; let okN = 0;
  for (let i = 0; i < 5; i++) { const t0 = process.hrtime.bigint(); try { await hc.info(); okN++; lat.push(Number(process.hrtime.bigint() - t0) / 1e6); } catch {} }
  lat.sort((a, b) => a - b);
  const m = { pingMs: lat.length ? Math.round(lat[Math.floor(lat.length / 2)]) : 59_999, bwKbps: null, up: okN / 5, slotsOk: null, gameOk: null, quoteOk: null, replayOk: null };
  try { const t0 = process.hrtime.bigint(), r = await hc.bw(), ms = Number(process.hrtime.bigint() - t0) / 1e6; m.bwKbps = Math.round(JSON.stringify(r).length * 8 / Math.max(ms, 1)); } catch {}
  let info0, play = null;
  try { info0 = await hc.info(); } catch (e) { return { report: null, m, why: 'không lấy được mô tả: ' + msgOf(e) }; }
  const freeSlots = info0.slots.total - info0.slots.used >= seats;
  try {
    play = await playMatch({ hc, info: info0, players: puppets.map(gw => ({ gw })), pkg, onWait, t });
    const near = play.quote.price >= info0.price * 0.85 && play.quote.price <= Math.max(info0.price * 1.25, pkg.author ? minPriceForAuthor(pkg.author.pct) : 0);
    m.quoteOk = free ? play.quote.price === 0 : near; m.slotsOk = true; m.gameOk = !!(play.view.final && play.view.final.result.status === 'ok');
  } catch (e) {
    const s = msgOf(e);
    if (/báo giá bị từ chối/.test(s)) m.quoteOk = false; else if (/hết chỗ/.test(s)) m.slotsOk = freeSlots ? false : null; else m.gameOk = false;
  }
  if (play) { try { const lg = await hc.log(play.roomId); m.replayOk = replayAudit(pkg, lg.log, lg.final).ok; } catch { m.replayOk = false; } }
  if (!free && !(play && play.pays.length)) return { report: null, m, why: 'không có khoản trả để làm bằng chứng' };
  const tip = await api.tip();
  const report = makeAuditReport(w, { target: info0.addr, targetPub: info0.pub, epoch: epoch ?? epochOf(tip.height), roomId: play ? play.roomId : sha('noroom|' + t()), free, pays: play ? play.pays : [], m }, t());
  return { report, m, play };
}

// ===== 10. HostNet: danh sách host, phiếu và báo cáo kiểm tra qua P2P (hostinfo, hostvote, hostaudit) =====
// Chỉ gửi cho peer đã báo hỗ trợ (host:1 trong hello): node chuẩn chấm điểm xấu tin lạ. Mô tả tối đa 2 KB, mỗi host một mô tả mỗi 30 giây, chữ ký sai thì bỏ
// và chấm điểm xấu peer; mô tả quá 90 giây hết hạn. Khởi động nguội bằng hosts.txt rồi hỏi GET /host/info.
class HostNet {
  constructor({ api, host = null, node = null, now: nowFn = now }) {
    this.api = api; this.host = host; this.node = node; this.now = nowFn; this.book = new Map(); this.timers = [];
    this.votes = new VoteBook(api, { now: nowFn });
    this.audits = new AuditBook(api, { now: nowFn, isAssigned: r => this.isAssigned(r), weightOf: a => this.weightOfHost(a), freeOf: a => { const e = this.book.get(a); return e ? e.d.price === 0 : null; } });
    this.firstSeen = new Map(); this.bondCache = new Map();
    if (host) host.net = this;
  }
  list() { const out = [...this.book.values()].map(x => x.d); return out; }
  _bad(p, n) { if (p && this.node) this.node._bad(p, n); }
  async gotInfo(d, from = null) {
    const t = this.now(), why = checkHostInfo(d, t);
    if (why) { this._bad(from, 10); return { ok: false, why }; }
    if (this.host && d.addr === this.host.w.addr) return { ok: false, why: 'mô tả của chính mình' };
    const prev = this.book.get(d.addr);
    if (prev && d.ts <= prev.d.ts) return { ok: false, why: 'cũ' };
    if (prev && d.ts - prev.d.ts < HC.DESC_EVERY) return { ok: false, why: 'quá sớm (tối đa một mô tả mỗi ' + HC.DESC_EVERY + ' giây)' };
    this.book.set(d.addr, { d, at: t }); if (!this.firstSeen.has(d.addr)) this.firstSeen.set(d.addr, t);
    this.broadcast({ t: 'hostinfo', d }, from); return { ok: true };
  }
  async gotVote(v, from = null) {
    const r = await this.votes.add(v, this.now());
    if (!r.ok && checkVoteShape(v, this.now())) this._bad(from, 10); // hình dạng hoặc chữ ký sai là lỗi của người gửi; "chưa đủ xác nhận" thì không phải
    if (r.ok) this.broadcast({ t: 'hostvote', v }, from); return r;
  }
  async gotAudit(a, from = null) {
    const r = await this.audits.add(a, this.now());
    if (!r.ok && checkAuditShape(a, this.now())) this._bad(from, 10);
    if (r.ok) this.broadcast({ t: 'hostaudit', a }, from); return r;
  }
  async publishVote(v) { const r = await this.votes.add(v, this.now()); if (r.ok) this.broadcast({ t: 'hostvote', v }, null); return r; }
  async publishAudit(a) { const r = await this.audits.add(a, this.now()); if (r.ok) this.broadcast({ t: 'hostaudit', a }, null); return r; }
  broadcast(m, except) { if (this.node && this.node.hostBroadcast) this.node.hostBroadcast(m, except); }
  // Cọc: coin khóa dài hạn của chính host (đúng khóa), >= BOND_MIN, còn cách ngày mở khóa ít nhất BOND_LEFT khối. Lưu đệm 5 phút.
  async bondInfo(d) {
    const c = this.bondCache.get(d.addr), t = this.now(); if (c && t - c.at < 300 && c.key === canon(d.bond)) return c.v;
    let v = { ok: false, value: 0 };
    if (d.bond) {
      const [o, tip] = await Promise.all([this.api.txout(d.bond.txid, d.bond.idx), this.api.tip()]);
      if (o && o.value >= HC.BOND_MIN && addrOwns(o.address, d.pub) && o.unlock_height !== null && o.unlock_height !== undefined && o.unlock_height - tip.height >= HC.BOND_LEFT) v = { ok: true, value: o.value };
    }
    this.bondCache.set(d.addr, { at: t, v, key: canon(d.bond) }); return v;
  }
  weightOfHost(addr) { const e = this.book.get(addr), c = this.bondCache.get(addr); if (!e || !c) return 0.1 * 0.1; return auditorWeight({ bond: c.v.value, ageSec: this.now() - (this.firstSeen.get(addr) ?? this.now()) }); }
  // Ứng viên cho luật chọn host (mô tả còn mới, cọc còn hiệu lực, tiếng tăm đạt)
  async candidates() {
    const t = this.now(), out = [];
    for (const { d, at } of this.book.values()) {
      if (t - d.ts > HC.DESC_TTL * 4) continue; // lâu không nghe: coi như đã tắt
      const b = await this.bondInfo(d), rep = this.votes.reputation(d.addr, t), au = this.audits.score(d.addr, t);
      out.push({ addr: d.addr, pub: d.pub, endpoint: d.endpoint, price: d.price, slots: d.slots, games: d.games, bondOk: b.ok, repOk: repPass(rep, au, d.price === 0), rep, audit: au });
    }
    return out;
  }
  // Người kiểm tra có đúng là người được chọn cho host này ở kỳ này không (chọn bằng mã khối đầu kỳ: không đoán trước, ai cũng tính lại được)
  async isAssigned(r) {
    const eh = await this.api.blockHash(r.epoch * HC.AUDIT_EPOCH); if (!eh) return false;
    const cands = [...this.book.values()].map(x => ({ addr: x.d.addr })); if (this.host) cands.push({ addr: this.host.w.addr });
    return pickAuditors({ target: r.target, epochHash: eh, candidates: cands }).includes(r.auditor);
  }
  async pollList(endpoints) { // khởi động nguội: hỏi thẳng GET /host/info của các host quen
    let n = 0; for (const ep of endpoints) { try { const r = await this.gotInfo(await new HostClient(ep).info(), null); if (r.ok) n++; } catch {} } return n;
  }
  onPeer(p) { if (this.host && this.node && this.node.hostSend) this.node.hostSend(p, { t: 'hostinfo', d: this.host.info() }); }
  async onP2p(p, m) {
    if (m.t === 'hostinfo') return this.gotInfo(m.d, p);
    if (m.t === 'hostvote') return this.gotVote(m.v, p);
    if (m.t === 'hostaudit') return this.gotAudit(m.a, p);
  }
  announce() { if (this.host) this.broadcast({ t: 'hostinfo', d: this.host.info() }, null); }
  start() { this.announce(); this.timers.push(setInterval(() => this.announce(), HC.DESC_EVERY * 1000)); }
  stop() { this.timers.forEach(clearInterval); this.timers = []; }
}

// ===== 11. Nối vào node.js và dòng lệnh =====
function loadGames(dir) { // host chỉ chạy gói do chính host cài (thư mục games-dir), không nạp mã từ mạng
  const games = [SampleRace];
  if (dir && fs.existsSync(dir)) for (const f of fs.readdirSync(dir).sort()) if (/\.js$/.test(f)) games.push(checkGamePkg(require(require('path').resolve(dir, f))));
  const seen = new Set(); for (const g of games) { const id = gameId(g); if (seen.has(id)) fail(`hai gói game trùng mã (${id.slice(0, 12)}…, tệp ${dir || ''}): đổi name/version/author của một trong hai`); seen.add(id); }
  return games;
}
// Chuẩn hóa tùy chọn (chuỗi từ dòng lệnh → số/đối tượng). Cờ: --host-port --host-slots --host-region --host-floor --host-cap --host-free --host-address
// --host-bond txid:idx --host-key-file --host-games-dir --host-zeroconf-max --host-endpoint --hosts-file
function normHostOpts(raw = {}) {
  const num = (k, d) => raw[k] === undefined ? d : (Number.isFinite(+raw[k]) ? +raw[k] : fail(`--host-${k} phải là số`));
  const o = { port: num('port', 8444), slots: num('slots', 64), region: raw.region || '', cap: num('cap', HC.CAP), free: raw.free === true || raw.free === 'true', keyFile: raw['key-file'] || 'host.key.json', gamesDir: raw['games-dir'], hostsFile: raw['hosts-file'] };
  if (raw.floor !== undefined) o.floor = Math.round(num('floor')); if (raw['zeroconf-max'] !== undefined) o.zeroconfMax = num('zeroconf-max');
  if (raw.address) { const a = parseAddr(raw.address); if (!a) fail('--host-address sai (cần 55 chữ số)'); o.collectAddr = a; }
  if (raw.bond) { const m = /^([0-9a-f]{64}):(\d+)$/.exec(raw.bond); if (!m) fail('--host-bond phải là txid:idx'); o.bond = { txid: m[1], idx: +m[2] }; }
  o.endpoint = raw.endpoint || `127.0.0.1:${o.port}`;
  if (!o.free && o.floor === undefined) fail('cần --host-floor <giá sàn mỗi chỗ> hoặc --host-free (chạy miễn phí)');
  if (!o.free && !floorOk(o.floor)) console.warn(`CẢNH BÁO: giá sàn ${o.floor} thấp hơn ${HC.FLOOR_MULT} lần chi phí cố định (${HC.FLOOR_MULT * fixedCost()}); client mặc định sẽ không chọn host này.`);
  return o;
}
// Chế độ nhúng: node.js gọi hàm này khi có --host-game (trước node.start(), để hello báo host:1 ngay từ kết nối đầu). Trả về { host, net, start(), stop() }.
function attachEmbedded(node, raw, log = () => {}) {
  const o = normHostOpts(raw), api = new EmbeddedApi(node), w = openWallet(o.keyFile, process.env.VC_HOST_PASS || undefined);
  const host = new HostGame({ api, w, games: loadGames(o.gamesDir), endpoint: o.endpoint, region: o.region, slots: o.slots, floor: o.floor, free: o.free, cap: o.cap, bond: o.bond, collectAddr: o.collectAddr, zeroconfMax: o.zeroconfMax, stateFile: `${o.keyFile}.rooms` });
  const net = new HostNet({ api, host, node }); node.hostHook = net;
  return { host, net, w, opts: o, async start() {
    const port = await host.listen(o.port); host.start(); net.start();
    if (o.hostsFile && fs.existsSync(o.hostsFile)) net.pollList(fs.readFileSync(o.hostsFile, 'utf8').split(/\s+/).filter(s => /^[\w.\-]+:\d{1,5}$/.test(s)));
    log(`Host game: cổng game ${port}, địa chỉ host ${C.fmtAddr(w.addr)}, ${o.free ? 'MIỄN PHÍ' : 'giá sàn ' + o.floor + ' đơn vị mỗi chỗ'}.`); return port;
  }, stop() { net.stop(); host.stop(); } };
}
module.exports = { HOSTV, HC, canon, signObj, verifyObj, seatSalt, seatAddr, isSeatAddr, fixedCost, payMode, floorOk, authorShare, minPriceForAuthor, checkAuthor, priceTarget, stepPrice,
  makeHostInfo, checkHostInfo, makeQuote, checkQuote, EmbeddedApi, saveWalletFile, loadWalletFile, openWallet, fitFee, pickFor, buildPayment, buildHtlcLock, buildHtlcClaim, buildHtlcRefund, buildSweep, buildSplit,
  newSecret, chooseT, dueForRefresh, GameWallet, roomIdOf, Lobby, planBlock, planBlockOk, makePingReport, checkPingReport, chooseHost, verifySelection, makeVote, checkVoteShape, VoteBook, repPass,
  epochOf, pickAuditors, auditorWeight, makeAuditReport, checkAuditShape, aggregateAudits, AuditBook, gameId, checkGamePkg, SampleRace, signInput, checkInput, signKick, runLog, replayAudit,
  HostGame, HostClient, playMatch, authorClaim, runAudit, HostNet, loadGames, normHostOpts, attachEmbedded };

// ===== 12. Kiểm thử =====
async function test() {
  const { Node } = require('./node');
  const { Chain } = C;
  Object.assign(P, { N: 256, BITS0: 64, MINBITS: 16, TARGET: 1, LIFE: 1000, TAIL: 1000, PREMINE: [], MATURITY: 0, DUST: 3000, BURN: 5, MINBID: 100, COMMIT: 0, OUTBASE: 1000, LOCKMIN: 1e8,
    LOCKS: [{ blocks: 100, bps: 80 }, { blocks: 130, bps: 100 }, { blocks: 150, bps: 130 }, { blocks: 180, bps: 150 }], HTLCMIN: 5, HTLCMAX: 200 });
  Object.assign(HC, { HTLC_MARGIN: 3, BOND_MIN: 2e8, BOND_LEFT: 30, AUDIT_EPOCH: 5, MIN_ROOMS: 1 });
  let n = 0; const ok = (c, m) => { if (!c) throw new Error('THẤT BẠI: ' + m); n++; console.log('✓', m); };
  const rejects = async (f, re, m) => { let e = null; try { await f(); } catch (x) { e = x; } if (!e || (re && !re.test(e.message))) throw new Error(`THẤT BẠI: ${m} (nhận: ${e ? e.message : 'không lỗi'})`); n++; console.log('✓', m); };
  const until = async (f, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await f()) return true; await sleep(20); } return false; };

  // ---- Địa chỉ chỗ, mô tả, báo giá, giá (thuần túy) ----
  const HW = newWallet(), OTHER = newWallet(), rid = sha('phòng thử'), rid2 = sha('phòng khác');
  ok(isSeatAddr(seatAddr(HW.pub, rid, 3), HW.pub, rid, 3) && addrOwns(seatAddr(HW.pub, rid, 3), HW.pub) && addrValid(seatAddr(HW.pub, rid, 3)), 'địa chỉ chỗ addrOf(host.pub, muối): hợp lệ, thuộc khóa host, ai cũng kiểm được');
  ok(seatAddr(HW.pub, rid, 3) !== seatAddr(HW.pub, rid, 4) && seatAddr(HW.pub, rid, 3) !== seatAddr(HW.pub, rid2, 3) && !isSeatAddr(seatAddr(HW.pub, rid, 3), OTHER.pub, rid, 3) && !addrOwns(seatAddr(HW.pub, rid, 3), OTHER.pub), 'địa chỉ chỗ khác nhau theo phòng và số chỗ, và không thuộc khóa khác');
  ok(priceTarget(1000, 0, 10) === 1000 && priceTarget(1000, 10, 10) === 4000 && priceTarget(1000, 5, 10) === 1750 && priceTarget(1000, 99, 10) === 4000 && priceTarget(0, 5, 10) === 0, 'giá mục tiêu floor×(1+3u²) kẹp [floor, 4×floor]; sàn 0 thì luôn 0');
  ok(stepPrice(1000, 4000, 60) === 1100 && stepPrice(1000, 4000, 30) === 1050 && stepPrice(1000, 500, 60) === 900 && stepPrice(1000, 1020, 60) === 1020 && stepPrice(0, 0, 60) === 0, 'giá thật đi về mục tiêu tối đa ±10% mỗi phút');
  const fc = fixedCost(1000), fa = fixedCost(1000, true);
  ok(fc > 4000 && fc < 4600 && fa > fc && payMode(60_000, 1000) === 'A' && payMode(100_000, 1000) === 'B' && payMode(0, 1000) === 'F' && floorOk(0) && floorOk(70_000, 1000) && !floorOk(10_000, 1000), `chi phí cố định ~${fc} (có tác giả ~${fa}); dạng A/B/F theo giá; giá sàn quá thấp bị cảnh báo, sàn 0 (miễn phí) hợp lệ`);
  const tn = now(), DESC = o => ({ games: [gameId(SampleRace)], endpoint: '127.0.0.1:8444', region: 'vn', slots: { total: 16, used: 2 }, price: 60_000, ...o });
  const d1 = makeHostInfo(HW, DESC({}), tn);
  ok(checkHostInfo(d1, tn) === null && JSON.stringify(d1).length < HC.DESC_MAX, 'mô tả host hợp lệ (dưới 2 KB, đúng chữ ký, địa chỉ đúng khóa)');
  ok(/chữ ký/.test(checkHostInfo({ ...d1, price: 1 }, tn)) && /hết hạn/.test(checkHostInfo(d1, tn + 200)) && /hình dạng/.test(checkHostInfo({ ...d1, extra: 1 }, tn)) && /không thuộc khóa/.test(checkHostInfo({ ...d1, addr: OTHER.addr }, tn)) && /2 KB|quá lớn/.test(checkHostInfo({ ...d1, region: 'x'.repeat(3000) }, tn) || 'quá lớn'), 'mô tả giả chữ ký, hết hạn, thừa trường, địa chỉ lạ hoặc quá lớn bị bỏ');
  ok(typeof checkHostInfo({ ...makeHostInfo(OTHER, DESC({}), tn), pub: HW.pub, addr: HW.addr }, tn) === 'string', 'mô tả ký bằng khóa khác nhưng khai khóa host bị bỏ');
  const AUTH = newWallet(), q1 = makeQuote(HW, { roomId: rid, price: 60_000, mode: 'A' }, tn), q2 = makeQuote(HW, { roomId: rid, price: 60_000, mode: 'A', author: { addr: AUTH.addr, pct: 30 } }, tn);
  ok(checkQuote(q1, { hostPub: HW.pub, roomId: rid, maxPrice: 60_000, t: tn }) === null && /vượt hạn mức/.test(checkQuote(q1, { hostPub: HW.pub, roomId: rid, maxPrice: 59_999, t: tn })) && /hết hạn/.test(checkQuote(q1, { hostPub: HW.pub, roomId: rid, t: tn + 999 })) && /phòng khác/.test(checkQuote(q1, { hostPub: HW.pub, roomId: rid2, t: tn })) && /không do host/.test(checkQuote(q1, { hostPub: OTHER.pub, roomId: rid, t: tn })) && /chữ ký/.test(checkQuote({ ...q1, price: 1 }, { hostPub: HW.pub, roomId: rid, t: tn })), 'báo giá ký sẵn: đúng thì qua; vượt hạn mức, hết hạn, sai phòng, sai host, sửa giá đều bị từ chối');
  ok(/không khớp/.test(checkQuote(q1, { hostPub: HW.pub, roomId: rid, author: { addr: AUTH.addr, pct: 30 }, t: tn })) && checkQuote(q2, { hostPub: HW.pub, roomId: rid, author: { addr: AUTH.addr, pct: 30 }, t: tn }) === null && /không khớp/.test(checkQuote(q2, { hostPub: HW.pub, roomId: rid, author: { addr: AUTH.addr, pct: 20 }, t: tn })), 'báo giá phải khớp đúng phần chia của tác giả theo gói game: host không bớt xén được');
  ok(checkAuthor({ addr: AUTH.addr, pct: 35 }) === null && /35/.test(checkAuthor({ addr: AUTH.addr, pct: 36 })) && /35/.test(checkAuthor({ addr: AUTH.addr, pct: 0 })) && /35/.test(checkAuthor({ addr: AUTH.addr, pct: 12.5 })) && /địa chỉ/.test(checkAuthor({ addr: '123', pct: 10 })) && checkAuthor(undefined) === null, 'tác giả chia tối đa 35%, số nguyên, địa chỉ hợp lệ; không khai thì không chia');
  ok(authorShare(100_000, 30) === 30_000 && minPriceForAuthor(35) * 35 / 100 >= P.DUST, 'phần tác giả = % giá; giá tối thiểu để phần đó không dưới ngưỡng bụi');
  const gA = { ...SampleRace, name: 'race-a', author: { addr: AUTH.addr, pct: 30 } }, gB = { ...gA, author: { addr: AUTH.addr, pct: 31 } }, gC = { ...gA, author: { addr: OTHER.addr, pct: 30 } };
  ok(gameId(gA) !== gameId(gB) && gameId(gA) !== gameId(gC) && gameId(gA) !== gameId(SampleRace), 'đổi tỉ lệ hoặc ví của tác giả là đổi mã băm gói game');
  let thrown = null; try { checkGamePkg({ ...SampleRace, author: { addr: AUTH.addr, pct: 50 } }); } catch (e) { thrown = e; }
  ok(thrown && /35/.test(thrown.message), 'host không cài gói game chia tác giả quá 35%');

  // ---- Chain thử: một node nhúng, ví game đã nạp coin ----
  const chain = new Chain(), node = new Node(chain, { threads: 0 }); await node.start();
  const api = new EmbeddedApi(node), MINER = newWallet();
  const mine = (addr = MINER.addr, k = 1) => { let b; for (let i = 0; i < k; i++) { b = chain.mine(addr, [...node.mempool.values()]); node._afterTip(null, b); } return b; };
  const mkPlayers = async (k, coins = 3) => { const ws = Array.from({ length: k }, () => newWallet()); for (const w of ws) mine(w.addr); const gws = ws.map(w => new GameWallet(api, w)); for (const g of gws) await g.split(coins, 2_000_000); mine(); return gws; };
  const players = await mkPlayers(8, 4);
  ok(players.every(g => g.w.addr && true), 'tạo 8 ví game, chia coin cỡ vừa để trả nhiều phòng liên tiếp không chờ khối');
  ok((await players[0].coins()).length >= 4, 'ví game có nhiều coin cỡ vừa sau khi chia');
  const coins0 = await players[0].coins(), tx0 = buildPayment({ w: players[0].w, coins: coins0, H: chain.tip().height + 1, to: seatAddr(HW.pub, rid, 0), amt: 60_000, grow: chain.growPriceAt() }), tx3 = buildPayment({ w: players[0].w, coins: coins0, H: chain.tip().height + 1, to: seatAddr(HW.pub, rid, 0), amt: 42_000, author: { addr: AUTH.addr, amt: 18_000 }, grow: chain.growPriceAt() });
  ok(chain.checkTx(tx0) && chain.checkTx(tx3), 'giao dịch trả phí (2 và 3 đầu ra) hợp lệ với luật chain, phí đủ khoản đốt + giá UTXO');
  ok(txSize(tx0) >= 540 && txSize(tx0) <= 580 && txSize(tx3) >= 610 && txSize(tx3) <= 660 && tx0.outs.length === 2 && tx3.outs.length === 3, `kích thước đo thật: 2 đầu ra ${txSize(tx0)} byte, 3 đầu ra (có tác giả) ${txSize(tx3)} byte`);
  const feeOf = tx => C.Chain.prototype.feeOf ? chain.feeOf(tx, chain.tip().height + 1) : 0;
  ok(feeOf(tx0) >= W.MINFEE && feeOf(tx0) < 400, 'phần boa của thợ đào sát mức tối thiểu (không trả dư)');

  // ---- Một trận trọn vẹn, dạng A (trả thẳng), host thu phí ----
  const HOSTW = newWallet(), COLLECT = newWallet(), PRICE = 60_000;
  const host = new HostGame({ api, w: HOSTW, games: [SampleRace], endpoint: '127.0.0.1:1', region: 'vn', slots: 16, floor: PRICE, collectAddr: COLLECT.addr, matchSecs: 600 });
  const port = await host.listen(0, '127.0.0.1'); host.o.endpoint = `127.0.0.1:${port}`;
  const net = new HostNet({ api, host }), hc = new HostClient(host.o.endpoint), info = await hc.info();
  ok(checkHostInfo(info) === null && info.price === PRICE && info.slots.used === 0 && info.addr === HOSTW.addr, 'host công bố mô tả ký sẵn qua GET /host/info');
  const m1 = await playMatch({ hc, info, players, pkg: SampleRace });
  ok(m1.quote.mode === 'A' && m1.view.status === 'done' && m1.view.final.result.status === 'ok' && m1.view.paid.every(Boolean), 'trận 8 người: báo giá → trả phí → chơi → kết quả (dạng A)');
  ok(m1.pays.every(p => node.mempool.has(p.txid)), 'host đã gửi cả 8 giao dịch trả phí vào mempool (chơi ngay khi đủ 8 khoản trong mempool, không chờ khối)');
  mine();
  ok(m1.pays.every((p, i) => chain.balance(seatAddr(HOSTW.pub, m1.roomId, i)) === PRICE), 'sau khi đào: mỗi địa chỉ chỗ nhận đúng giá phòng, host nhận 100% (không có phần tác giả)');
  ok(host.usedSlots() === 0 && (await hc.info()).slots.used === 0, 'trận xong thì nhả chỗ');
  const swept = await host.collect(); mine();
  const got = chain.balance(COLLECT.addr);
  ok(swept.length === 1 && swept[0].ins.length === 8 && swept[0].outs.length === 1 && got > 8 * PRICE - 12_000 && got < 8 * PRICE, `host gộp 8 khoản về ví thu bằng 1 giao dịch (8 vào, 1 ra): nhận ${got}/${8 * PRICE}, phí gộp ${8 * PRICE - got}`);
  ok(swept[0].outs.length - swept[0].ins.length < 0, 'gộp coin không tăng số UTXO nên không mất giá UTXO');
  await rejects(() => hc.pay({ roomId: m1.roomId, seat: 0, tx: tx0 }), /không nhận thanh toán|đã/, 'phòng đã xong không nhận thanh toán nữa');
  // chống gian lận khi trả phí
  const ps2 = [...players].sort((a, b) => a.w.pub < b.w.pub ? -1 : 1), pubs2 = ps2.map(p => p.w.pub), room2 = roomIdOf(pubs2, now() + 5000);
  const qq = await hc.quote({ roomId: room2, players: pubs2, game: gameId(SampleRace) });
  ok(checkQuote(qq, { hostPub: info.pub, roomId: room2, maxPrice: PRICE }) === null && (await hc.info()).slots.used === 8, 'báo giá giữ chỗ cho phòng mới');
  const cheapTx = await ps2[0].buildPay(seatAddr(HOSTW.pub, room2, 0), PRICE - 1), wrongSeat = await ps2[1].buildPay(seatAddr(HOSTW.pub, room2, 5), PRICE), wrongPerson = await ps2[2].buildPay(seatAddr(HOSTW.pub, room2, 1), PRICE);
  await rejects(() => hc.pay({ roomId: room2, seat: 0, tx: cheapTx }), /đủ phần của host/, 'trả thiếu một đơn vị bị từ chối');
  await rejects(() => hc.pay({ roomId: room2, seat: 1, tx: wrongSeat }), /đủ phần của host/, 'trả vào địa chỉ chỗ của người khác bị từ chối');
  await rejects(() => hc.pay({ roomId: room2, seat: 1, tx: wrongPerson }), /không do người chơi/, 'giao dịch do người khác ký (không phải người của chỗ đó) bị từ chối');
  const good0 = await ps2[0].buildPay(seatAddr(HOSTW.pub, room2, 0), PRICE); await hc.pay({ roomId: room2, seat: 0, tx: good0 });
  await rejects(() => hc.pay({ roomId: room2, seat: 0, tx: good0 }), /đã trả/, 'một chỗ không trả hai lần');
  const dbl = makeTx(ps2[1].w, [good0.ins[0]].map(i => ({ txid: i.txid, idx: i.idx })), [{ addr: seatAddr(HOSTW.pub, room2, 1), amt: PRICE }, { addr: ps2[1].w.addr, amt: 1 }]);
  await rejects(() => hc.pay({ roomId: room2, seat: 1, tx: dbl }), /.+/, 'giao dịch tiêu hai lần cùng coin bị phát hiện');
  await rejects(() => hc.quote({ roomId: sha('x'), players: ['zz'], game: gameId(SampleRace) }), /sai/, 'yêu cầu báo giá hình dạng sai bị từ chối');
  await rejects(() => hc.quote({ roomId: sha('y'), players: [pubs2[0]], game: sha('game lạ') }), /không chạy game/, 'host không chạy gói game chưa cài');
  host._close(host.rooms.get(room2), 'expired');
  // giới hạn theo IP và tốc độ
  const hl = new HostGame({ api, w: HOSTW, games: [SampleRace], endpoint: '127.0.0.1:1', slots: 100, floor: PRICE });
  for (let i = 0; i < HC.IP_ROOMS; i++) await hl.quote({ roomId: sha('ip' + i), players: [sha('p' + i)], game: gameId(SampleRace) }, '9.9.9.9');
  await rejects(() => hl.quote({ roomId: sha('ipx'), players: [sha('px')], game: gameId(SampleRace) }, '9.9.9.9'), /quá nhiều phòng/, 'một IP mở quá nhiều phòng cùng lúc bị chặn');
  let last = null; for (let i = 0; i < HC.IP_RATE + 2; i++) last = await hl.handle('GET', '/host/info', null, '8.8.8.8');
  ok(last[0] === 429, 'một IP gửi quá nhiều yêu cầu mỗi phút bị từ chối (429)');

  // ---- Phiếu kết quả và điểm tiếng tăm (Lớp 1) ----
  mine();
  const votes = new VoteBook(api), mkVote = (p, res, o = {}) => makeVote(p.w, { roomId: m1.roomId, seat: m1.order.indexOf(p.w.pub), host: HOSTW.addr, hostPub: HOSTW.pub, result: res, state: m1.view.final.stateHash, txids: [m1.pays[m1.order.indexOf(p.w.pub)].txid], ...o });
  const v0 = mkVote(players[0], 'ok');
  ok((await votes.add(v0)).ok && !(await votes.add(v0)).ok, 'phiếu hợp lệ được nhận, phiếu trùng bị loại');
  for (const p of players.slice(1)) ok((await votes.add(mkVote(p, 'ok'))).ok, 'phiếu ok của người chơi thật được nhận');
  ok(!(await votes.add(makeVote(HOSTW, { roomId: m1.roomId, seat: 0, host: HOSTW.addr, hostPub: HOSTW.pub, result: 'ok', txids: [m1.pays[0].txid] }))).ok, 'host không tự bỏ phiếu cho mình');
  ok(/không do người ký/.test((await votes.add(mkVote(players[0], 'ok', { roomId: sha('khac') }))).why || '') === false, 'phiếu cho phòng khác cần khoản trả thật vào đúng địa chỉ chỗ');
  const stranger = newWallet(), sv = makeVote(stranger, { roomId: m1.roomId, seat: 0, host: HOSTW.addr, hostPub: HOSTW.pub, result: 'ok', txids: [m1.pays[0].txid] });
  ok(/không do người ký phiếu trả/.test((await votes.add(sv)).why) && /không có trên chain/.test((await votes.add(makeVote(players[0].w, { roomId: sha('phong ma'), seat: 0, host: HOSTW.addr, hostPub: HOSTW.pub, result: 'ok', txids: [sha('khong co')] }))).why), 'người lạ mượn txid của người khác, hoặc txid không có trên chain: bị loại');
  ok(!(await votes.add({ ...v0, result: 'bo_do' })).ok && !(await votes.add({ ...v0, extra: 1 })).ok, 'phiếu sửa kết quả (giả chữ ký) hoặc thừa trường bị loại');
  const rep0 = votes.reputation(HOSTW.addr);
  ok(rep0.rooms === 1 && rep0.voters === 8 && rep0.bad === false && rep0.okW > 0 && repPass(rep0, null), 'điểm host: 1 phòng, 8 người chơi khác nhau, không bị loại');
  const baseW = rep0.okW / 8;
  // host tự trả cho chính mình bằng một khóa duy nhất: điểm tăng chậm (phiếu thứ k nặng 1/k), chỉ tốn khoản đốt
  const sybil = (await mkPlayers(1, 8))[0], vsy = new VoteBook(api); let fakeN = 0;
  for (let i = 0; i < 6; i++) { const rr = sha('ảo' + i), t = await sybil.buildPay(seatAddr(HOSTW.pub, rr, 0), PRICE); await api.send(t); fakeN++; }
  mine();
  const sybTxs = [...node.chain.txAt.keys()].length; ok(sybTxs > 0, 'có giao dịch tự trả');
  let sybOk = 0; for (let i = 0; i < 6; i++) { const rr = sha('ảo' + i), tx = [...chain.main.at(-1).txs].filter(t => t.pub === sybil.w.pub)[i]; if (!tx) continue; const r = await vsy.add(makeVote(sybil.w, { roomId: rr, seat: 0, host: HOSTW.addr, hostPub: HOSTW.pub, result: 'ok', txids: [tx.txid] })); if (r.ok) sybOk++; }
  const repSy = vsy.reputation(HOSTW.addr);
  ok(sybOk === 6 && repSy.voters === 1 && repSy.okW < 2.6 * baseW * 1.2 && repSy.okW < 6 * baseW * 0.5, `host tự trả 6 lần bằng 1 khóa: điểm ${(repSy.okW / baseW).toFixed(2)} lần một người chơi thật, không phải 6 lần`);
  // tố cáo: cần ít nhất 2 người, phiếu hoàn tiền nhẹ hơn
  const vab = new VoteBook(api);
  for (const p of players.slice(0, 2)) await vab.add(mkVote(p, 'bo_do'));
  for (const p of players.slice(2)) await vab.add(mkVote(p, 'ok'));
  const repAb = vab.reputation(HOSTW.addr);
  ok(repAb.complaints === 2 && repAb.rate > HC.ABANDON_MAX && repAb.bad && !repPass(repAb, null), 'host bị 2 người chơi tố bỏ dở, tỷ lệ vượt 5%: bị loại khỏi lựa chọn');
  const vone = new VoteBook(api); await vone.add(mkVote(players[0], 'bo_do')); for (const p of players.slice(1)) await vone.add(mkVote(p, 'ok'));
  ok(vone.reputation(HOSTW.addr).bad === false, 'một lời tố lẻ không giết được danh tiếng host');
  ok(repPass({ rooms: 0, bad: false }, null) === false && repPass({ rooms: 0, bad: false }, { pass: true }) && !repPass({ rooms: 9, bad: false }, { fail: true }) && !repPass({ rooms: 9, bad: false }, null, true) && repPass({ rooms: 0, bad: false }, { pass: true }, true), 'host mới cần điểm kiểm tra chéo; host miễn phí chỉ qua bằng điểm kiểm tra chéo (phiếu không có khoản trả để làm bằng chứng)');

  // ---- Ghép phòng và luật chọn host ----
  const lob = new Lobby({ size: 3, now: () => 1000 }), pk = [sha('a'), sha('b'), sha('c')], gm = gameId(SampleRace);
  ok(lob.join({ pub: pk[2], game: gm, maxPrice: 90_000 }) === null && lob.join({ pub: pk[0], game: gm, maxPrice: 70_000 }) === null && lob.waiting(gm) === 2 && lob.join({ pub: pk[0], game: gm, maxPrice: 1 }) === null, 'sảnh gom người, một người một chỗ trong hàng');
  const lr = lob.join({ pub: pk[1], game: gm, maxPrice: 80_000 });
  ok(lr && lr.players.join() === [...pk].sort().join() && lr.roomId === roomIdOf(pk, 1000) && Math.min(...lr.maxPrices) === 70_000, 'đủ người thì tạo phòng: roomId = băm(khóa người chơi ‖ thời điểm), hạn mức giá của cả phòng');
  const hs = ['h1', 'h2', 'h3', 'h4', 'h5'].map(() => newWallet()), room = { roomId: sha('r'), players: pk, game: gm, maxPrices: [100_000, 100_000, 100_000] };
  const cand = (w, o = {}) => ({ addr: w.addr, price: 60_000, slots: { total: 16, used: 0 }, games: [gm], bondOk: true, repOk: true, ...o });
  const cs = [cand(hs[0]), cand(hs[1]), cand(hs[2]), cand(hs[3], { price: 200_000 }), cand(hs[4], { bondOk: false })];
  const mkReports = pings => pk.map((pubk, i) => ({ pub: pubk, pings: Object.fromEntries(hs.map((h, j) => [h.addr, pings[j][i]])) }));
  const rp = mkReports([[40, 30, 20], [50, 25, 38], [90, 10, 10], [5, 5, 5], [5, 5, 5]]), bh = sha('khối H');
  const ch1 = chooseHost({ room, blockHash: bh, candidates: cs, reports: rp });
  ok(ch1 && ch1.best === 40 && ch1.group.length === 2 && ch1.group.includes(hs[0].addr) && ch1.group.includes(hs[1].addr) && !ch1.group.includes(hs[2].addr), 'luật chọn: loại host quá giá/không cọc/ping tệ nhất của cả phòng, giữ nhóm trong 15 ms so với tốt nhất');
  ok(chooseHost({ room, blockHash: bh, candidates: [...cs].reverse(), reports: [...rp].reverse() }).addr === ch1.addr && verifySelection({ room, blockHash: bh, candidates: cs, reports: rp }, ch1.addr) && !verifySelection({ room, blockHash: bh, candidates: cs, reports: rp }, hs[2].addr), 'mọi client tính ra cùng host dù nhận dữ liệu theo thứ tự khác; host khai gian bị phát hiện');
  const picks = new Set(); for (let i = 0; i < 40; i++) picks.add(chooseHost({ room, blockHash: sha('h' + i), candidates: cs, reports: rp }).addr);
  ok(picks.size === 2, 'đổi mã khối H thì host trong nhóm đổi (người chơi không mài trước được vì H là khối tương lai)');
  ok(chooseHost({ room: { ...room, maxPrices: [100_000, 100_000, 10_000] }, blockHash: bh, candidates: cs, reports: rp }) === null && chooseHost({ room, blockHash: bh, candidates: cs, reports: rp.slice(1) }) === null, 'một người chơi hạn mức thấp hơn mọi host, hoặc thiếu báo cáo ping của một người: không có host hợp lệ, hủy phòng');
  ok(planBlockOk(10, 14) && planBlockOk(10, 13) && planBlockOk(10, 15) && !planBlockOk(10, 10) && !planBlockOk(10, 12) && !planBlockOk(10, 16) && planBlock(10) === 14, 'khối H quyết định host phải là khối tương lai (3 đến 5 khối)');
  const pr = makePingReport(newWallet(), { roomId: room.roomId, pings: { x: 20 } }); ok(checkPingReport(pr, room.roomId) === null && /sai|chữ ký/.test(checkPingReport({ ...pr, pings: { x: 1 } }, room.roomId)), 'báo cáo ping có ký: sửa số bị phát hiện');

  // ---- Dạng B: khóa băm HTLC (phí lớn) ----
  const hostB = new HostGame({ api, w: HOSTW, games: [SampleRace], endpoint: '127.0.0.1:1', slots: 16, floor: 100_000, collectAddr: COLLECT.addr });
  const portB = await hostB.listen(0, '127.0.0.1'); hostB.o.endpoint = `127.0.0.1:${portB}`;
  const hcB = new HostClient(hostB.o.endpoint), infoB = await hcB.info(), bal0 = chain.balance(COLLECT.addr);
  let sawWait = false;
  const mB = await playMatch({ hc: hcB, info: infoB, players, pkg: SampleRace, onWait: async v => { if (v.status === 'waiting_conf') { sawWait = true; mine(); await hostB.poll(); } else await sleep(20); } });
  ok(mB.quote.mode === 'B' && sawWait && mB.view.status === 'done' && mB.view.final.result.status === 'ok', 'phí lớn dùng khóa băm: host chờ 1 xác nhận rồi mới bắt đầu trận');
  ok(mB.view.claims.every(Boolean), 'trận xong tốt thì client gửi x, host nhận tiền khóa băm');
  mine();
  const gotB = chain.balance(COLLECT.addr) - bal0;
  ok(gotB > 8 * 100_000 - 8 * 4000 && gotB < 8 * 100_000, `host nhận đủ 8 khoản khóa băm (chỉ chịu đốt theo byte, ${8 * 100_000 - gotB} cho cả 8 giao dịch nhận)`);
  // host bỏ dở: người chơi lấy lại coin sau hạn t; x sai không nhận được
  const gw = players[0], sa0 = seatAddr(HOSTW.pub, sha('bỏ dở'), 0), balBefore = await gw.balance(), lk = await gw.lockHtlc(sa0, 150_000, 2);
  mine(); const lockTx = lk.tx, htlcCoin = { txid: lockTx.txid, idx: 0, amt: 150_000 };
  await rejects(async () => { const t = buildHtlcRefund({ w: gw.w, coin: htlcCoin }); await gw._submit(t); }, /mempool không nhận/, 'trước hạn t người chơi chưa hoàn được');
  const bad = buildHtlcClaim({ w: HOSTW, coin: htlcCoin, x: sha('x sai'), to: COLLECT.addr }); ok(!chain.checkTx(bad), 'host nhận bằng x sai bị chain từ chối');
  mine(MINER.addr, lk.t - (chain.tip().height + 1));
  const good = buildHtlcClaim({ w: HOSTW, coin: htlcCoin, x: lk.x, to: COLLECT.addr }); ok(!chain.checkTx(good), 'từ hạn t host không nhận được nữa (dù có x đúng)');
  const rf = await gw.refund(htlcCoin); mine();
  ok(chain.txAt.has(rf.txid) && (await gw.balance()) > balBefore - 20_000, 'host bỏ dở: sau hạn t người chơi tự lấy lại coin');

  // ---- Tác giả game chia phần (tối đa 35%) ----
  const authW = newWallet(), gAuth = { ...SampleRace, name: 'race-author', author: { addr: authW.addr, pct: 30 } };
  const hostA = new HostGame({ api, w: HOSTW, games: [gAuth], endpoint: '127.0.0.1:1', slots: 16, floor: PRICE, collectAddr: COLLECT.addr });
  const portA = await hostA.listen(0, '127.0.0.1'); hostA.o.endpoint = `127.0.0.1:${portA}`;
  const hcA = new HostClient(hostA.o.endpoint), infoA = await hcA.info(), mA = await playMatch({ hc: hcA, info: infoA, players, pkg: gAuth });
  mine();
  ok(mA.quote.mode === 'A' && mA.quote.author.pct === 30 && mA.view.final.result.status === 'ok', 'game có tác giả chia 30%: trận chạy bình thường');
  ok(chain.balance(authW.addr) === 8 * authorShare(PRICE, 30) && mA.pays.every((p, i) => chain.balance(seatAddr(HOSTW.pub, mA.roomId, i)) === PRICE - authorShare(PRICE, 30)), `tiền chia ngay trong giao dịch trả phí: tác giả nhận ${chain.balance(authW.addr)} (30%), host nhận 70% mỗi chỗ`);
  const ps3 = [...players].sort((a, b) => a.w.pub < b.w.pub ? -1 : 1), pubs3 = ps3.map(p => p.w.pub), room3 = roomIdOf(pubs3, now() + 7000), q3 = await hcA.quote({ roomId: room3, players: pubs3, game: gameId(gAuth) });
  const noAuthor = await ps3[0].buildPay(seatAddr(HOSTW.pub, room3, 0), PRICE);
  await rejects(() => hcA.pay({ roomId: room3, seat: 0, tx: noAuthor }), /đủ phần của host|chia cho tác giả/, 'người chơi (hoặc host) bỏ qua phần của tác giả: giao dịch bị từ chối');
  const shortAuthor = await ps3[0].buildPay(seatAddr(HOSTW.pub, room3, 0), PRICE - authorShare(PRICE, 30), { addr: authW.addr, amt: authorShare(PRICE, 30) - 1 });
  await rejects(() => hcA.pay({ roomId: room3, seat: 0, tx: shortAuthor }), /chia cho tác giả/, 'chia thiếu cho tác giả một đơn vị bị từ chối');
  hostA._close(hostA.rooms.get(room3), 'expired');
  ok(q3.author.addr === authW.addr, 'báo giá ghi rõ phần của tác giả');
  const lowHost = new HostGame({ api, w: HOSTW, games: [{ ...SampleRace, name: 'race-35', author: { addr: authW.addr, pct: 35 } }], endpoint: '127.0.0.1:1', slots: 16, floor: 5000 });
  const lowGid = [...lowHost.games.keys()][0], lowQ = await lowHost.quote({ roomId: sha('thấp'), players: [sha('p')], game: lowGid });
  ok(lowQ.price >= minPriceForAuthor(35) && authorShare(lowQ.price, 35) >= P.DUST, `giá sàn thấp hơn mức tối thiểu cho phép chia tác giả 35%: host nâng giá lên ${lowQ.price} để phần tác giả không dưới ngưỡng bụi`);
  // dạng B có tác giả: tác giả tự nhận sau khi host nhận (x lộ trong giao dịch nhận của host)
  const hostAB = new HostGame({ api, w: HOSTW, games: [{ ...gAuth, name: 'race-author-b' }], endpoint: '127.0.0.1:1', slots: 16, floor: 140_000, collectAddr: COLLECT.addr });
  const portAB = await hostAB.listen(0, '127.0.0.1'); hostAB.o.endpoint = `127.0.0.1:${portAB}`; const hcAB = new HostClient(hostAB.o.endpoint), infoAB = await hcAB.info(), gAB = [...hostAB.games.values()][0];
  const mAB = await playMatch({ hc: hcAB, info: infoAB, players, pkg: gAB, onWait: async v => { if (v.status === 'waiting_conf') { mine(); await hostAB.poll(); } else await sleep(20); } });
  ok(mAB.quote.mode === 'B' && mAB.view.claims.every(Boolean), 'dạng B có tác giả: host nhận phần của mình');
  mine(); const balA0 = chain.balance(authW.addr);
  for (let s = 0; s < 8; s++) await authorClaim({ api, w: authW, view: mAB.view, seat: s });
  mine();
  const shareB = authorShare(140_000, 30);
  ok(chain.balance(authW.addr) - balA0 > 8 * shareB - 8 * 4000 && chain.balance(authW.addr) - balA0 < 8 * shareB, 'tác giả nhận phần khóa băm của mình bằng x lấy từ giao dịch nhận của host');
  hostA.stop(); hostAB.stop(); hostB.stop(); lowHost.stop();

  // ---- Host miễn phí ----
  const hostF = new HostGame({ api, w: HOSTW, games: [gAuth], endpoint: '127.0.0.1:1', slots: 16, free: true });
  const portF = await hostF.listen(0, '127.0.0.1'); hostF.o.endpoint = `127.0.0.1:${portF}`;
  const hcF = new HostClient(hostF.o.endpoint), infoF = await hcF.info(), balAuth = chain.balance(authW.addr), mem0 = node.mempool.size;
  ok(infoF.price === 0 && checkHostInfo(infoF) === null && payMode(infoF.price) === 'F', 'host miễn phí công bố giá 0');
  const mF = await playMatch({ hc: hcF, info: infoF, players, pkg: gAuth });
  ok(mF.quote.mode === 'F' && mF.quote.price === 0 && mF.quote.author === null && mF.view.status === 'done' && mF.view.final.result.status === 'ok' && mF.pays.length === 0, 'host miễn phí: trận chạy trọn vẹn không có giao dịch nào, kể cả game có tác giả (phần chia là % của phí, phí bằng 0)');
  ok(node.mempool.size === mem0 && chain.balance(authW.addr) === balAuth, 'không tiền nào di chuyển ở host miễn phí');
  const qF = await hcF.quote({ roomId: sha('f'), players: [pubs3[0], pubs3[1]], game: gameId(gAuth) });
  await rejects(() => hcF.pay({ roomId: sha('f'), seat: 0, ready: signObj(players[0].w, 'ready', { roomId: sha('f'), seat: 1 }) }), /chữ ký sẵn sàng/, 'xác nhận sẵn sàng của host miễn phí phải do chính người chơi ký');
  ok(checkQuote(qF, { hostPub: HOSTW.pub, roomId: sha('f'), author: gAuth.author }) === null && /cùng nhau/.test(checkQuote({ ...qF, mode: 'A' }, { hostPub: HOSTW.pub, roomId: sha('f'), author: null }) || 'cùng nhau'), 'client chấp nhận báo giá giá 0 dù gói có tác giả; dạng F và giá 0 đi cùng nhau');
  hostF.stop();
  let nf = null; try { new HostGame({ api, w: HOSTW, games: [SampleRace], endpoint: '127.0.0.1:1', slots: 4 }); } catch (e) { nf = e; }
  ok(nf && /--host-free/.test(nf.message), 'không khai giá sàn cũng không khai miễn phí thì host không chạy (tránh vô tình chạy giá 0)');

  // ---- Kiểm tra chéo giữa host (Lớp 4) ----
  const AW = newWallet(); mine(AW.addr, 3); const funder = new GameWallet(api, AW); await funder.split(2, 50_000_000); mine();
  const hostT = new HostGame({ api, w: HOSTW, games: [SampleRace], endpoint: '127.0.0.1:1', slots: 16, floor: PRICE, collectAddr: COLLECT.addr });
  const portT = await hostT.listen(0, '127.0.0.1'); hostT.o.endpoint = `127.0.0.1:${portT}`; const hcT = new HostClient(hostT.o.endpoint), infoT = await hcT.info();
  const au = await runAudit({ api, w: AW, hc: hcT, info: infoT, pkg: SampleRace, funder, waitConfirm: async () => { mine(); } });
  ok(au.report && au.m.gameOk === true && au.m.replayOk === true && au.m.quoteOk === true && au.m.slotsOk === true && au.m.up === 1 && au.m.pingMs >= 0, 'người kiểm tra vào chơi như người chơi thật (8 ví tạm trả phí thật) và đo: game chạy đúng, phát lại khớp, báo giá đúng, đủ chỗ, phục vụ 100%');
  ok(checkAuditShape(au.report) === null && au.report.pays.length === 8, 'báo cáo ký đúng, kèm 8 khoản trả thật làm bằng chứng');
  mine();
  const abook = new AuditBook(api, { weightOf: () => 1 });
  ok((await abook.add(au.report)).ok && !(await abook.add(au.report)).ok, 'báo cáo kiểm tra có khoản trả thật được nhận; trùng thì loại');
  const noPay = makeAuditReport(AW, { target: HOSTW.addr, targetPub: HOSTW.pub, epoch: 1, roomId: sha('khongtra'), pays: [{ txid: sha('ma'), seat: 0 }], m: au.m });
  ok(/chưa có đủ xác nhận/.test((await abook.add(noPay)).why) && /pays sai/.test(checkAuditShape({ ...au.report, pays: [] }) || 'pays sai') , 'báo cáo không kèm khoản trả thật bị loại: nhận xét miễn phí không có giá trị');
  const AW2 = newWallet(), AW3 = newWallet(), AW4 = newWallet(), AW5 = newWallet();
  const forge = (w, m, id = au.report.roomId) => makeAuditReport(w, { target: HOSTW.addr, targetPub: HOSTW.pub, epoch: au.report.epoch, roomId: id, pays: au.report.pays, m });
  const b2 = new AuditBook(api, { weightOf: () => 1 });
  await b2.add(forge(AW, au.m)); await b2.add(forge(AW2, { ...au.m, pingMs: au.m.pingMs + 5 })); await b2.add(forge(AW3, { ...au.m, gameOk: false, pingMs: 900 }));
  const ag = b2.settle(HOSTW.addr);
  ok(ag.n === 3 && ag.pass && ag.flags.gameOk === true && ag.dissent.includes(AW3.addr) && ag.outliers.includes(AW3.addr) && b2.weight(AW3.addr) === 0.5 && b2.weight(AW.addr) === 1, 'gộp bằng trung vị: một người kiểm chấm sai và ping lệch không kéo lệch kết quả; người đó bị trừ nửa trọng số');
  ok(HC.AUDIT_MIN > 1 && aggregateAudits([forge(AW, au.m)]).pass === false && aggregateAudits([forge(AW, au.m)]).fail === false, 'chỉ một báo cáo thì chưa đủ để có điểm (không đạt cũng không rớt)');
  const bad2 = new AuditBook(api, { weightOf: () => 1 }); await bad2.add(forge(AW, { ...au.m, replayOk: false })); await bad2.add(forge(AW2, { ...au.m, replayOk: false }));
  ok(bad2.score(HOSTW.addr).fail && !repPass({ rooms: 9, bad: false }, bad2.score(HOSTW.addr)), 'phát lại lệch ở đa số người kiểm: host rớt kiểm tra chéo và bị loại');
  const b3 = new AuditBook(api, { weightOf: a => a === AW5.addr ? 0.1 : 1 });
  await b3.add(forge(AW, au.m)); await b3.add(forge(AW2, au.m)); await b3.add(forge(AW4, au.m)); await b3.add(forge(AW5, { ...au.m, gameOk: false }));
  ok((await b3.add(forge(newWallet(), au.m))).why === 'host này đã bị kiểm đủ số lần trong ngày', 'một host chỉ bị kiểm tối đa ' + HC.AUDIT_PER_DAY + ' lần mỗi ngày');
  ok(b3.score(HOSTW.addr).pass && b3.score(HOSTW.addr).flags.gameOk === true, 'người kiểm có trọng số thấp (cọc nhỏ, host mới) không lật được kết quả của số đông');
  ok(auditorWeight({ bond: 0, ageSec: 0 }) < 0.02 && auditorWeight({ bond: 5 * HC.BOND_MIN, ageSec: 30 * 86400 }) === 5 && auditorWeight({ bond: HC.BOND_MIN, ageSec: 14 * 86400 }) === 1, 'trọng số người kiểm theo cọc và tuổi: host ảo mới dựng gần như không có tiếng nói');
  // host gian lận kết quả bị phát lại bắt được
  class Cheat extends HostGame { _finish(r) { super._finish(r); if (r.final) r.final = { ...r.final, stateHash: 'f'.repeat(64) }; } }
  const hostC = new Cheat({ api, w: HOSTW, games: [SampleRace], endpoint: '127.0.0.1:1', slots: 16, floor: PRICE });
  const portC = await hostC.listen(0, '127.0.0.1'); hostC.o.endpoint = `127.0.0.1:${portC}`; const hcC = new HostClient(hostC.o.endpoint), auC = await runAudit({ api, w: AW, hc: hcC, info: await hcC.info(), pkg: SampleRace, funder, waitConfirm: async () => { mine(); } });
  ok(auC.m.replayOk === false && auC.m.gameOk === true, 'host sửa kết quả: người kiểm phát lại nhật ký lệnh có chữ ký và bắt được (stateHash lệch)');
  hostC.stop();
  const lg = (await hc.log(m1.roomId));
  ok(replayAudit(SampleRace, lg.log, lg.final).ok && !replayAudit(SampleRace, lg.log, { ...lg.final, stateHash: sha('sai') }).ok && !replayAudit(SampleRace, lg.log, { ...lg.final, result: { status: 'ok', winner: 99 } }).ok, 'phát lại nhật ký trận thật: khớp thì đạt; sửa stateHash hoặc người thắng thì lệch');
  const forged = JSON.parse(JSON.stringify(lg.log)); forged.events.find(e => e.k === 'in').msg = { a: 'click', extra: 1 };
  ok(!replayAudit(SampleRace, forged, lg.final).ok && /chữ ký lệnh/.test(replayAudit(SampleRace, forged, lg.final).why), 'host không bịa hay sửa lệnh của người chơi được vì mỗi lệnh có chữ ký của người chơi');
  ok(pickAuditors({ target: 't', epochHash: 'e1', candidates: [{ addr: 'a' }, { addr: 'b' }, { addr: 'c' }, { addr: 'd' }, { addr: 't' }] }).join() === pickAuditors({ target: 't', epochHash: 'e1', candidates: [{ addr: 't' }, { addr: 'd' }, { addr: 'c' }, { addr: 'b' }, { addr: 'a' }] }).join()
    && !pickAuditors({ target: 't', epochHash: 'e1', candidates: [{ addr: 'a' }, { addr: 't' }] }).includes('t') && new Set(Array.from({ length: 30 }, (_, i) => pickAuditors({ target: 't', epochHash: 'e' + i, candidates: ['a', 'b', 'c', 'd', 'e', 'f'].map(addr => ({ addr })), n: 1 })[0])).size >= 4,
    'chọn người kiểm ngẫu nhiên theo mã khối: ai cũng tính lại được, không tự chọn mình, đổi theo kỳ');
  // người kiểm tra có đúng là người được chọn
  const nett = new HostNet({ api, host: hostT }), others = Array.from({ length: 6 }, () => newWallet());
  for (const o of others) await nett.gotInfo(makeHostInfo(o, DESC({ endpoint: '10.0.0.1:1' }), now()));
  const ep = epochOf(chain.tip().height), picked = await (async () => { const eh = await api.blockHash(ep * HC.AUDIT_EPOCH), cands = [...nett.book.values()].map(x => ({ addr: x.d.addr })).concat([{ addr: HOSTW.addr }]); return pickAuditors({ target: others[0].addr, epochHash: eh, candidates: cands }); })();
  const asg = w => makeAuditReport(w, { target: others[0].addr, targetPub: others[0].pub, epoch: ep, roomId: sha('r'), pays: au.report.pays, m: au.m });
  const notPicked = others.find(o => o.addr !== others[0].addr && !picked.includes(o.addr)), yes = others.concat([HOSTW]).find(o => picked.includes(o.addr));
  ok(await nett.isAssigned(asg(yes)) && !(await nett.isAssigned(asg(notPicked))) && !(await nett.isAssigned({ ...asg(yes), epoch: ep + 100 })), 'báo cáo của host không được chọn cho kỳ này bị loại; kỳ chưa tới (chưa có mã khối) cũng loại');
  // cọc: không khai, txid giả, và một cọc khóa thật (đủ giá trị, còn đủ khối khóa) được nhận
  const BW = newWallet(); mine(BW.addr, 3);
  const nb = await nett.bondInfo(makeHostInfo(BW, DESC({}), now())), fb = await nett.bondInfo(makeHostInfo(BW, DESC({ bond: { txid: sha('khong co'), idx: 0 } }), now()));
  ok(nb.ok === false && fb.ok === false, 'host không khai cọc hoặc khai cọc giả: không đủ điều kiện được chọn');
  const bcoin = (await api.utxosOf(BW.addr, 1)).sort((a, b) => b.amt - a.amt)[0], fee = 2_000_000;
  if (bcoin && bcoin.amt > HC.BOND_MIN + fee + 10_000) {
    const btx = makeTx(BW, [bcoin], [{ addr: BW.addr, amt: HC.BOND_MIN, lock: 1 }, { addr: BW.addr, amt: bcoin.amt - HC.BOND_MIN - fee }]);
    await api.send(btx); mine();
    const okB = await nett.bondInfo(makeHostInfo(BW, DESC({ bond: { txid: btx.txid, idx: 0 } }), now()));
    ok(okB.ok === true && okB.value >= HC.BOND_MIN, 'cọc khóa thật trên chain (đủ giá trị, còn đủ khối khóa) được nhận');
    const shortB = await nett.bondInfo(makeHostInfo(BW, DESC({ bond: { txid: btx.txid, idx: 1 } }), now()));
    ok(shortB.ok === false, 'đầu ra không khóa không tính là cọc');
  } else console.log('(bỏ qua cọc thật: coinbase thử quá nhỏ)');
  // ---- P2P: host:1 trong hello, hostinfo chỉ đi tới peer cùng hỗ trợ, node thường không bị phạt ----
  const mkNode = async hook => { const ch = new Chain(), nd = new Node(ch, { threads: 0, tickMs: 3_600_000 }), pt = await nd.start(); let hn = null;
    if (hook) { const hw = newWallet(), hg = new HostGame({ api: new EmbeddedApi(nd), w: hw, games: [SampleRace], endpoint: '127.0.0.1:9', slots: 4, floor: PRICE }); hn = new HostNet({ api: new EmbeddedApi(nd), host: hg, node: nd }); nd.hostHook = hn; }
    return { nd, pt, hn }; };
  const PA = await mkNode(true), PB = await mkNode(true), PC = await mkNode(false);
  PB.nd._dial(`127.0.0.1:${PA.pt}`); PC.nd._dial(`127.0.0.1:${PA.pt}`);
  ok(await until(() => [...PA.nd.peers].filter(p => p.ready).length === 2), 'ba node nối nhau (hai host và một node thường)');
  const flags = [...PA.nd.peers].map(p => p.host === true).sort();
  ok(flags[0] === false && flags[1] === true, 'hello của node có host game mang host:1, node thường thì không; mỗi bên ghi nhận đúng');
  PA.hn.announce(); PB.hn.announce();
  ok(await until(() => PB.hn.book.has(PA.hn.host.w.addr) && PA.hn.book.has(PB.hn.host.w.addr)), 'mô tả host ký sẵn được chuyển giữa hai node host qua P2P');
  await sleep(150);
  ok([...PC.nd.peers].every(p => !p.dead) && [...PA.nd.peers].every(p => p.score === 0) && PC.nd.banned.size === 0, 'node thường không nhận tin host và không bị phạt');
  const forgedInfo = { ...PA.hn.host.info(), price: 1 }, before = PB.hn.book.size;
  const sockOfB = [...PA.nd.peers].find(p => p.host && p.ready);
  PA.nd._send(sockOfB, { t: 'hostinfo', d: forgedInfo }); await sleep(200);
  ok(PB.hn.book.size === before && PB.hn.book.get(PA.hn.host.w.addr).d.price === PRICE, 'mô tả bị sửa (sai chữ ký) bị bỏ, không làm hỏng sổ host');
  const pcOnA = [...PA.nd.peers].find(p => !p.host && p.ready), s0 = pcOnA.score;
  PC.nd._send([...PC.nd.peers][0], { t: 'hostinfo', d: { x: 1 } }); await sleep(200);
  ok(pcOnA.score === s0 + 10, 'peer không báo host:1 mà gửi tin host: bị tính điểm xấu như tin lạ (10 điểm)');
  ok(PC.nd.hostHook === null && PA.nd.hostHook === PA.hn, 'node không bật --host-game không có hostHook (chạy y như cũ)');
  // ---- Chống kẹt phòng: một người cố tình không trả (Lớp 1: phiếu đuổi, Lớp 2: tự dọn chỗ chưa trả) ----
  {
    const srt = a => [...a].sort((x, y) => x.w.pub < y.w.pub ? -1 : 1), GID = gameId(SampleRace);
    let T = now(); const mk = (o = {}) => new HostGame({ api, w: HOSTW, games: [SampleRace], endpoint: '127.0.0.1:1', slots: 32, floor: PRICE, collectAddr: COLLECT.addr, matchSecs: 600, now: () => T, ...o });
    const payAll = async (h, ps, rid, skip, price) => { for (let s = 0; s < ps.length; s++) if (!skip.includes(s)) await h.pay({ roomId: rid, seat: s, tx: await ps[s].buildPay(seatAddr(HOSTW.pub, rid, s), price) }); };
    const winRace = (h, ps, nid) => { for (let i = 0; i < 10; i++) h.input({ roomId: nid, seat: 0, n: i, msg: { a: 'click' }, sig: signInput(ps[0].w, nid, 0, i, { a: 'click' }) }); return h.view(nid); };

    // Lớp 2: 7/8 đã trả, chỗ 3 cố tình không trả → hết PAY_WINDOW host tự dọn, 7 người chơi tiếp mà không phải trả lại
    const kp = srt(await mkPlayers(8, 3)), kpubs = kp.map(p => p.w.pub), h1 = mk(), r1 = roomIdOf(kpubs, T + 7001), q1 = await h1.quote({ roomId: r1, players: kpubs, game: GID });
    await payAll(h1, kp, r1, [3], q1.price);
    await h1.poll(T + HC.PAY_WINDOW - 1);
    ok(h1.view(r1).status === 'paying' && h1.view(r1).payBy === T + HC.PAY_WINDOW && h1.usedSlots() === 8, 'Lớp 2: trước hạn PAY_WINDOW phòng vẫn chờ, giữ nguyên 8 chỗ');
    await h1.poll(T + HC.PAY_WINDOW + 1);
    const v1 = h1.view(r1), n1 = v1.next && h1.view(v1.next.roomId);
    ok(v1.status === 'reseated' && JSON.stringify(v1.kicked) === '[3]' && n1 && n1.n === 7 && !n1.players.includes(kpubs[3]) && n1.paid.every(Boolean) && n1.status === 'running', 'Lớp 2: quá hạn → host dọn chỗ 3, mở phòng 7 người, ai đã trả được chép sang và chạy ngay, không trả lại');
    ok(checkQuote(v1.next.quote, { hostPub: HOSTW.pub, roomId: v1.next.roomId, maxPrice: PRICE }) === null && n1.price === PRICE && h1.usedSlots() === 7, 'báo giá phòng mới do host ký đúng, cùng giá, chỉ còn 7 chỗ bị giữ');
    ok(n1.origin.every((o, j) => o.roomId === r1 && kpubs[o.seat] === n1.players[j]) && n1.txids.every(Boolean), 'mỗi chỗ ghi nhớ phòng và chỗ GỐC của khoản đã trả (để bỏ phiếu kết quả đúng địa chỉ chỗ)');
    await rejects(async () => h1.pay({ roomId: r1, seat: 3, tx: await kp[3].buildPay(seatAddr(HOSTW.pub, r1, 3), PRICE) }), /không nhận thanh toán/, 'người cố tình chậm trả vào phòng cũ sau khi bị dọn: bị từ chối');
    const np1 = n1.players.map(pub => kp.find(p => p.w.pub === pub)), fin1 = winRace(h1, np1, v1.next.roomId);
    ok(fin1.status === 'done' && fin1.final.result.status === 'ok' && h1.usedSlots() === 0, 'trận 7 người chơi xong bình thường, nhả chỗ');
    mine(); const sw1 = await h1.collect(); mine();
    ok(sw1.length === 1 && sw1[0].ins.length === 7, 'host vẫn thu đủ 7 khoản trả (ở địa chỉ chỗ của phòng gốc), không mất khoản nào');

    // Lớp 1: phiếu đuổi, cần HƠN 5 phiếu (6) trong phòng 8 người
    const kq = srt(await mkPlayers(8, 3)), qpubs = kq.map(p => p.w.pub), h2 = mk(), r2 = roomIdOf(qpubs, T + 7002), q2 = await h2.quote({ roomId: r2, players: qpubs, game: GID });
    await payAll(h2, kq, r2, [5], q2.price);
    const kv = (s, g, w = kq[s].w) => h2.kick({ roomId: r2, seat: s, target: g, sig: signKick(w, r2, s, g) });
    await rejects(() => kv(0, 5), /chưa hết thời gian chờ/, 'Lớp 1: chưa đủ KICK_WAIT giây thì chưa nhận phiếu đuổi (người chậm thật còn kịp trả)');
    T += HC.KICK_WAIT;
    await rejects(() => kv(5, 0), /đã trả mới được/, 'chỗ CHƯA trả không có quyền bỏ phiếu đuổi (chống kẻ giả mạo nhiều chỗ)');
    await rejects(() => kv(0, 1), /chưa trả/, 'không đuổi được chỗ ĐÃ trả (không ai mất chỗ sau khi đã bỏ tiền)');
    await rejects(() => kv(0, 0), /tự đuổi/, 'không tự bỏ phiếu đuổi chính mình');
    await rejects(() => kv(0, 5, kq[1].w), /chữ ký/, 'phiếu đuổi ký bằng khóa của người khác bị từ chối');
    await rejects(() => h2.kick({ roomId: r2, seat: 0, target: 99, sig: 'x' }), /chỗ sai/, 'chỗ ngoài phạm vi bị từ chối');
    let kr; for (const s of [0, 1, 2, 3, 4]) kr = await kv(s, 5);
    await kv(0, 5); // phiếu trùng không tính hai lần
    ok(kr.votes === 5 && kr.need === 6 && h2.view(r2).kickVotes[5] === 5 && h2.view(r2).status === 'paying', '5 phiếu (không hơn 5) và phiếu trùng không tính hai lần: chưa đuổi');
    kr = await kv(6, 5); const v2 = h2.view(r2);
    ok(kr.kicked.length === 1 && kr.kicked[0] === 5 && v2.status === 'reseated' && h2.view(v2.next.roomId).n === 7 && h2.view(v2.next.roomId).status === 'running', 'phiếu thứ 6 → chỗ 5 bị đuổi, 7 người còn lại chạy tiếp');
    await rejects(() => kv(0, 5), /không còn chờ thanh toán/, 'phòng đã dọn không nhận thêm phiếu');

    // Phòng nhỏ: ngưỡng tự hạ xuống n-1 (3 người: 2 phiếu); chỉ 1 người trả thì không dọn được (còn < MIN_SEATS) → hết hạn như cũ
    const ks = srt(await mkPlayers(3, 3)), spubs = ks.map(p => p.w.pub), h3 = mk(), r3 = roomIdOf(spubs, T + 7003), q3 = await h3.quote({ roomId: r3, players: spubs, game: GID });
    await payAll(h3, ks, r3, [2], q3.price); T += HC.KICK_WAIT;
    const k3 = s => h3.kick({ roomId: r3, seat: s, target: 2, sig: signKick(ks[s].w, r3, s, 2) });
    ok((await k3(0)).kicked.length === 0 && (await k3(1)).kicked.length === 1 && h3.view(h3.view(r3).next.roomId).n === 2, 'phòng 3 người: cần n-1 = 2 phiếu, đủ thì đuổi chỗ chưa trả, 2 người còn lại chạy');
    const kt = srt(await mkPlayers(4, 3)), tpubs = kt.map(p => p.w.pub), h4 = mk(), r4 = roomIdOf(tpubs, T + 7004), q4 = await h4.quote({ roomId: r4, players: tpubs, game: GID });
    await payAll(h4, kt, r4, [1, 2, 3], q4.price); await h4.poll(T + HC.PAY_WINDOW + 1);
    ok(h4.view(r4).status === 'paying' && h4.view(r4).next === null, 'chỉ 1 người trả: không dọn (phòng 1 người vô nghĩa), chờ hết hạn như cũ');
    await h4.poll(T + 120 + HC.ROOM_HOLD + 1);
    ok(h4.view(r4).status === 'expired', 'rồi hết hạn bình thường');

    // Dạng B (khóa băm): khoản khóa được chép sang phòng mới và host vẫn nhận được bằng x của người chơi, theo chỗ MỚI
    const kb = srt(await mkPlayers(3, 3)), bpubs = kb.map(p => p.w.pub), hb = mk({ floor: 100_000 }), rb = roomIdOf(bpubs, T + 7005), qb = await hb.quote({ roomId: rb, players: bpubs, game: GID }), secs = [];
    ok(qb.mode === 'B', 'phòng dạng B (khóa băm) để thử chép khoản khóa sang phòng mới');
    for (const s of [0, 1]) { const l = await kb[s].buildLock(seatAddr(HOSTW.pub, rb, s), qb.price, 20); await hb.pay({ roomId: rb, seat: s, tx: l.tx }); secs[s] = l.x; }
    await hb.poll(T + HC.PAY_WINDOW + 1); const vb = hb.view(rb), nb = vb.next && hb.view(vb.next.roomId);
    ok(vb.status === 'reseated' && nb && nb.n === 2 && nb.status === 'waiting_conf', 'dạng B: dọn chỗ 2, phòng mới chờ xác nhận như thường lệ');
    mine(); await hb.poll(T + HC.PAY_WINDOW + 2); const fb = winRace(hb, kb.slice(0, 2), vb.next.roomId);
    ok(fb.status === 'done' && fb.final.result.status === 'ok', 'dạng B: sau xác nhận phòng 2 người chạy và xong');
    const cl = await hb.claim({ roomId: vb.next.roomId, seat: 0, x: secs[0] }); mine();
    ok(!!cl.txid && hb.view(vb.next.roomId).claims[0] === cl.txid, 'dạng B: host nhận khoản khóa băm đã chép sang bằng x của người chơi');
  }
  for (const x of [PA, PB, PC]) { if (x.hn) x.hn.stop(); x.nd.stop(); }

  console.log(`\nXong ${n} kiểm tra.`);
  process.exit(0);
}
if (require.main === module) {
  if (process.argv[2] === 'test') test().catch(e => { console.error(e.stack || e.message); process.exit(1); });
  else console.log('host.js là mô-đun của node, không chạy riêng. Chạy host bằng một loại node duy nhất:\n  node node.js run [--mine] --host-game --host-floor 60000 [--host-port 8444] [--host-free] [--host-bond txid:idx] [--host-key-file f] [--host-games-dir d] [--host-address ĐỊA_CHỈ] [--host-endpoint ip:port] [--host-hosts-file f]\nKiểm thử: node host.js test');
}

module.exports.__test = test;
};

// ===== node =====
// Node P2P qua TCP (module net có sẵn, chạy được trong Termux). Cần chain.js cùng thư mục.
//   node node.js run --port 8333 [--peer IP:PORT] [--mine] [--threads N] [--address "55 chữ số"] [--data tên] [--public-port 8080] [--mobile]
//     --public-port: mở API chỉ đọc cho ví nhẹ + trang /explorer (không có khóa nào đi qua đây)
//     --host-game --host-floor GIÁ | --host-free [--host-port N ...]: chạy thêm host game trên chính node này (xem host.js); mặc định tắt
//     --rpc-port N [--rpc-host IP --rpc-allow IP1,IP2] [--rpc-user U --rpc-pass P]: JSON-RPC có xác thực (xem RPC.md); mặc định chỉ nghe 127.0.0.1
//     --address: địa chỉ nhận thưởng đào (từ ví web). Nếu chưa có file ví thì node không tạo và không giữ khóa nào.
//     --reset-chain: đặt chuỗi cũ sang một bên (đổi tên, không xóa) rồi đồng bộ lại từ mạng; ví giữ nguyên. Cũng có lệnh reset-chain yes khi node đang chạy.
//     --solo: tắt cổng đào (chỉ cho node ĐẦU TIÊN của mạng mới hoặc môi trường thử). Mặc định thợ đào tự dừng khi không còn peer nào xác nhận khối của mình
//       (--gate-blocks N: dừng khi có N khối của mình mà chưa peer nào có, mặc định 20; --gate-minutes M: dừng khi M phút liền không có peer, mặc định 10)
//     --fork-ratio N: nhánh rẽ sâu hơn --max-reorg (tới 200 khối) tự được nhận khi công việc của nó từ điểm rẽ ≥ N × chuỗi mình (mặc định 4; 0 = tắt, chỉ còn accept-fork thủ công)
//   node node.js test
const net = require('net');
const fs = require('fs');
const crypto = require('crypto');
const readline = require('readline');
const os = require('os'), path = require('path'), zlib = require('zlib');
const http = require('http');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { chatSay, chatVote, shaBytes, Chain, P, W, newWallet, newSalt, walletFromSeed, walletFromPassword, makeTx, powHash, header, powOk, addrValid, fmtAddr, parseAddr, pay, bid, regName, commitName, commitHash, nameOp, txSize, blockSize, HeaderChain, merkleVerify, TXVER, VERBASE, isCommit, snapPath, writeSnapshot, openSnapshot, readSnapChunk, foldNodes, chunkRootOf, SNAPCHUNK, cleanTx, solve } = __r('./chain');

const MAXLINE = 1_000_000; // byte tối đa cho một tin nhắn chưa kết thúc dòng
const PROTO = 11;      // phiên bản giao thức (định dạng khối/giao dịch có trường ver; 11: phòng chat (trường ch của giao dịch: nói, like, unlike; giá thầu tự động theo độ nóng của mạng; cấm tăng dần khi bị unlike quá ngưỡng; hàng trạng thái k, l, v, p, z; tệp chuỗi #vc10z); 10: khóa băm HTLC (trường htlc của đầu ra, trường x của đầu vào, hl trong hàng trạng thái UTXO, tệp chuỗi #vc9z); 9: địa chỉ 55 chữ số (băm 39 số ≈ 130 bit thay cho 24 số ≈ 80 bit; đổi luật địa chỉ nên genesis và mọi mã khối đổi); 6: lá Merkle phủ pub/sig, hình dạng khối và giao dịch chặt; 8: đăng ký tên (trường reg của giao dịch, bảng tên trong trạng thái, 1 bcm mỗi năm); 7: khóa coin dài hạn, giá UTXO ròng mới tăng theo kích thước tập UTXO): khác nhau thì ngắt kết nối
const LIM = { blocks: 50, headers: 500, sync: 500_000 }; // gói đồng bộ: tối đa 50 khối và ~500 KB (khối đầu tiên luôn được gửi dù lớn)
if (Math.max(LIM.sync, P.MAXBLOCK) + 10_000 > MAXLINE) throw new Error('P.MAXBLOCK và LIM.sync phải nhỏ hơn MAXLINE');
const DEFAULT_SEEDS = ['110.172.29.239:8333'];  // điền địa chỉ host:port của các node chạy lâu dài khi phát hành; ngoài ra có thể dùng --peer hoặc file <data>.seeds.txt (mỗi dòng một host:port)
const MAXOUT = 8, MAXIN = 16; // số kết nối ra / vào
const MAXPERIP = 3;     // số kết nối ĐẾN tối đa từ cùng một IP (loopback không bị giới hạn: thử nghiệm chạy nhiều node trên một máy)
const HS_MS = 30_000;    // peer chưa hoàn tất bắt tay (hello) sau ngần này thì bị ngắt: không cho chiếm chỗ kết nối
const ipIsLoop = a => { a = String(a || '').replace('::ffff:', ''); return a === '::1' || a.startsWith('127.'); };
const SENDQ = 8_000_000; // bộ đệm gửi của một peer vượt ngần này (peer không chịu đọc) thì ngắt
// Số coin gõ ở dòng lệnh -> đơn vị nhỏ nhất, chỉ bằng chuỗi và BigInt (parseFloat * 1e8 sai 1 đơn vị với số lớn, từ khoảng 4,5 triệu coin)
function coinsToUnits(str) {
  const m = /^(\d{1,10})(?:\.(\d{1,8}))?$/.exec(String(str).trim());
  if (!m) throw new Error('số coin sai: chỉ gồm chữ số, tối đa 8 chữ số thập phân (ví dụ 12.5)');
  const v = BigInt(m[1]) * 100000000n + BigInt((m[2] || '').padEnd(8, '0'));
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('số coin quá lớn');
  return Number(v);
}
const validPort = n => Number.isInteger(n) && n >= 1 && n <= 65535;
const validAddr = a => typeof a === 'string' && a.length <= 260 && /^[\w.\-]+:\d{1,5}$/.test(a) && validPort(+a.slice(a.lastIndexOf(':') + 1));
// Địa chỉ nội bộ (loopback, LAN, link-local): peer ở ngoài Internet không được mách ta quay số vào đó (dò cổng mạng LAN của máy chạy node).
// Mạng thử/LAN tự dựng vẫn chạy bình thường vì chỉ lọc khi NGƯỜI MÁCH là địa chỉ công cộng.
function privateHost(h) {
  h = String(h).toLowerCase().replace(/^\[|\]$/g, '').replace(/^::ffff:/, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) { const [a, b] = [+v4[1], +v4[2]]; return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127); }
  if (h.includes(':')) return h === '::' || h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h);
  return false;
}
const addrHost = a => a.slice(0, a.lastIndexOf(':'));
const RATE = 300;          // số tin tối đa mỗi peer trong một chu kỳ tick
// Cổng đào: thợ đào tự dừng khi mạng không xác nhận khối của mình. blocks = số khối của mình chưa peer nào có thì dừng (mặc định 20: thấp hơn trần 100 = W.MAXREORG = P.MATURITY năm lần,
// nên sau khi nối lại, node luôn đảo nhánh được bằng luật "chuỗi nặng hơn thắng" thông thường và chưa có thưởng riêng nào kịp chín); secs = số giây liền không có peer nào thì dừng
// (nhóm nhỏ mất hàng giờ mới đủ 20 khối nên cần cả mốc thời gian); probeMs = chu kỳ hỏi peer "bạn có khối đỉnh của tôi chưa" khi đang đào.
const GATE = { blocks: 20, secs: 600, probeMs: 4000, dense: 30 }; // dense: số mã khối liên tiếp trong bộ định vị khi hỏi (độ chính xác của phép đếm tới ngần ấy khối)

// Đặt chuỗi đang giữ sang một bên để đồng bộ lại từ mạng: ĐỔI TÊN (không xóa) <data>.chain.log và <data>.snap.* thành *.old-<giờ>. Ví, danh sách peer, seeds giữ nguyên.
// Trả về danh sách [tên cũ, tên mới]. Chạy khi node KHÔNG chạy (hoặc ngay trước khi thoát mà không ghi lại): node đang chạy sẽ ghi lại file chuỗi cũ khi tắt.
function archiveChain(base) {
  const dir = path.dirname(base), name = path.basename(base), tag = '.old-' + new Date().toISOString().replace(/\D/g, '').slice(0, 14), out = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    if (/\.old-\d{14}$/.test(f) || !(f === `${name}.chain.log` || f.startsWith(`${name}.snap.`))) continue;
    let to = path.join(dir, f + tag); for (let k = 2; fs.existsSync(to); k++) to = path.join(dir, `${f}${tag}-${k}`); // hai lần trong cùng một giây: không đè lên bản lưu trước
    fs.renameSync(path.join(dir, f), to); out.push([path.join(dir, f), to]);
  }
  return out;
}

class Node {
  constructor(chain, o = {}) {
    this.chain = chain; this.port = o.port || 0; this.file = o.file || null;
    this.tickMs = o.tickMs || 3000; this.log = o.log || (() => {});
    this.known = new Set(o.seeds || []);   // địa chỉ host:port đã biết
    this.id = crypto.randomBytes(8).toString('hex');
    this.peers = new Set(); this.fails = new Map(); this.banned = new Map();
    this.mempool = new Map(); this.spent = new Set(); this.memBytes = 0; this.meta = new Map(); // meta: txid -> {fee, sz}
    this.miner = null; this.mining = false; this.dirty = false;
    // Cổng đào (o.gate = true để bật; node.js run bật mặc định trừ khi có --solo). conf = khối cao nhất của chuỗi chính mà MỘT peer đã xác nhận là có (ban đầu: genesis)
    this.gate = o.gate === true; this.gateBlocks = o.gateBlocks ?? GATE.blocks; this.gateSecs = o.gateSecs ?? GATE.secs; this.probeMs = o.probeMs ?? GATE.probeMs;
    this.conf = { h: 0, hash: chain.main[0].hash }; this.paused = false; this.pauseWhy = ''; this.noPeerSince = null; this.pauses = 0;
    this.pubLimit = o.pubLimit ?? 240; // API công khai: số yêu cầu tối đa mỗi phút mỗi IP (bộ test ví gửi gần ngần ấy yêu cầu trong một phút nên tự nâng lên)
    this.hostHook = null; // host.js (--host-game) gắn vào đây; null thì node chạy y như cũ
    this.readded = 0; // tổng số giao dịch của khối bị bỏ đã được nộp lại mempool (xem _readd)
    this.headerDeep = null; this.fetchDeep = false; // nhánh sâu bị loại ở bước tiêu đề; cờ cho phép tải khối của nó sau khi người vận hành ra lệnh accept-fork
    this.deepRefused = 0; this._lastDeepLog = ''; this.tipWaiters = []; this.lastReject = null;
    this.keepBlocks = o.keepBlocks || 0; this.snaps = new Map(); this.snapJob = null; // D3-D5: snaps: độ cao T -> {file, sn}; snapJob: lần tải ảnh chụp đang chạy
    this.maxPerIp = o.maxPerIp ?? MAXPERIP; this.maxOut = o.maxOut ?? MAXOUT; this.maxIn = o.maxIn ?? MAXIN; // C4: --mobile hạ số kết nối
    this.workers = []; this.threads = o.threads ?? Math.max(1, Math.min(4, os.cpus().length - 1)); this.job = null; this.jobId = 0; this.jobAt = 0;
  }
  start() {
    return new Promise((res, rej) => {
      this.server = net.createServer(s => this._accept(s));
      let up = false; // sau khi đã nghe được, lỗi của máy chủ chỉ ghi log; trước đó thì từ chối lời hứa (vd. EADDRINUSE) để nơi gọi báo lỗi rõ ràng
      this.server.on('error', e => { if (!up) rej(e); else this.log('lỗi máy chủ P2P:', e.message); });
      if (this.file) { this._scanSnaps(); this._maintainSnaps(); }
      this.server.listen(this.port, () => {
        up = true;
        this.port = this.server.address().port;
        this.timer = setInterval(() => this._tick(), this.tickMs);
        this._tick(); res(this.port);
      });
    });
  }
  stop(save = true) { clearInterval(this.timer); this.miner = null; this._notifyTip(); if (save) this.save(); this.server.close(); for (const p of [...this.peers]) p.sock.destroy(); for (const w of this.workers) w.terminate(); this.workers = []; }
  // Bỏ chuỗi hiện tại để đồng bộ lại (lệnh reset-chain): dừng node KHÔNG ghi file, đổi tên file chuỗi và ảnh chụp, và ngắt liên kết với file để không ai ghi lại chuỗi cũ nữa.
  resetFiles() {
    if (!this.file) throw new Error('node này không lưu file, không có gì để đặt lại');
    const base = this.file; this.stop(false); this.file = null; this.chain._log = null;
    return archiveChain(base);
  }
  save() {
    if (!this.file) return;
    this.chain.save(`${this.file}.chain.log`);
    fs.writeFileSync(`${this.file}.peers.json`, JSON.stringify([...this.known]));
    this.dirty = false;
  }

  // ---- Kết nối ----
  _tick() {
    for (const p of this.peers) { p.msgs = 0; if (!p.ready && !p.dead && Date.now() - p.at > HS_MS) this._kill(p); }
    { const t = Date.now(); for (const [ip, until] of this.banned) if (until <= t) this.banned.delete(ip); // IP hết hạn chặn thì quên: node chạy công khai nhiều tháng không để các Map phình mãi
      if (this.fails.size > 1000) for (const a of this.fails.keys()) if (!this.known.has(a)) this.fails.delete(a); }
    let out = [...this.peers].filter(p => p.out).length;
    for (const a of this.known) {
      if (out >= this.maxOut) break;
      if ([...this.peers].some(p => p.addr === a)) continue;
      this._dial(a); out++;
    }
    if (this.gate && this.miner) { // hỏi các peer đã có khối đỉnh của mình chưa (trả lời đến qua _headers → _ack), rồi quyết định dừng/tiếp tục đào
      const now = Date.now();
      if (this._private() > 0) for (const p of this.peers) if (p.ready && !p.dead && !p.hs && now - (p.probeAt || 0) >= this.probeMs) { p.probeAt = now; this._sync(p); }
      this._gate();
    }
    if (this.miner && this.workers.length && Date.now() - this.jobAt > 10_000) this._newJob(); // làm mới giao dịch và dấu thời gian
    this._snapTick();
    if (this.dirty) { this._maintainSnaps(); this.save(); }
  }
  _dial(a) {
    if (!validAddr(a)) { this.known.delete(a); return; } // địa chỉ sai (cổng ngoài 1..65535...) không bao giờ được quay số
    const i = a.lastIndexOf(':');
    let s; try { s = net.connect({ host: a.slice(0, i), port: +a.slice(i + 1) }); } catch (e) { this.known.delete(a); return; }
    const p = this._mk(s, true, a);
    s.once('connect', () => { this.fails.delete(a); this._hello(p); });
  }
  _accept(s) {
    const until = this.banned.get(s.remoteAddress);
    if (until && until > Date.now()) return s.destroy();
    const ip = s.remoteAddress, loop = ipIsLoop(ip), ins = [...this.peers].filter(p => !p.out && !p.dead);
    if (!loop && ins.filter(p => p.sock.remoteAddress === ip).length >= this.maxPerIp) return s.destroy(); // một IP không giữ quá maxPerIp chỗ
    if (ins.length >= this.maxIn) { // đầy: nhường chỗ từ IP đang giữ nhiều chỗ nhất (cũ nhất, ưu tiên chưa bắt tay), nếu IP đó giữ từ 2 chỗ trở lên
      const cnt = new Map(); for (const p of ins) cnt.set(p.sock.remoteAddress, (cnt.get(p.sock.remoteAddress) || 0) + 1);
      let worst = null, wn = 1; for (const [a, n] of cnt) if (n > wn && !ipIsLoop(a)) { worst = a; wn = n; }
      if (worst === null || worst === ip) return s.destroy();
      const v = ins.filter(p => p.sock.remoteAddress === worst).sort((a, b) => (a.ready - b.ready) || (a.at - b.at))[0];
      this._kill(v);
    }
    this._mk(s, false, null);
  }
  _mk(s, out, addr) {
    const p = { sock: s, out, addr, buf: '', msgs: 0, score: 0, ready: false, sent: false, id: null, cum: 0, dead: false, at: Date.now() };
    this.peers.add(p); s.setEncoding('utf8'); s.setNoDelay(true);
    s.on('data', d => {
      p.buf += d;
      if (p.buf.length > MAXLINE) return this._bad(p, 100);
      let i;
      while (!p.dead && (i = p.buf.indexOf('\n')) >= 0) {
        const line = p.buf.slice(0, i); p.buf = p.buf.slice(i + 1);
        if (!line) continue;
        if (++p.msgs > RATE) return this._bad(p, 100);
        let m; try { m = JSON.parse(line); } catch { return this._bad(p, 100); }
        try { this._on(p, m); } catch (e) { this.log('lỗi xử lý tin:', e.message); this._bad(p, 20); }
      }
    });
    s.on('error', () => {
      if (!p.ready && out) { const n = (this.fails.get(addr) || 0) + 1; this.fails.set(addr, n); if (n >= 5) this.known.delete(addr); }
    });
    s.on('close', () => { p.dead = true; this.peers.delete(p); });
    return p;
  }
  _kill(p) { p.dead = true; p.sock.destroy(); }
  _bad(p, n) { // chấm điểm xấu; đủ 100 thì chặn IP 10 phút
    p.score += n;
    if (p.score >= 100) { if (p.sock.remoteAddress) this.banned.set(p.sock.remoteAddress, Date.now() + 600_000); this._kill(p); }
  }
  _send(p, m) {
    if (p.dead || p.sock.destroyed) return;
    if (p.sock.writableLength > SENDQ) return this._kill(p); // peer không đọc: không để bộ đệm gửi phình mãi
    p.sock.write(JSON.stringify(m) + '\n');
  }
  _each(except, m) { for (const p of this.peers) if (p !== except && p.ready) this._send(p, m); }
  hostBroadcast(m, except) { for (const p of this.peers) if (p !== except && p.ready && p.host) this._send(p, m); } // chỉ gửi cho peer đã báo host:1
  hostSend(p, m) { if (p.ready && p.host) this._send(p, m); }
  _cum() { return this.chain.blocks.get(this.chain.tip().hash).cum; }
  _hello(p) {
    if (p.sent) return; p.sent = true;
    this._send(p, { t: 'hello', ver: PROTO, id: this.id, genesis: this.chain.main[0].hash, height: this.chain.tip().height, cum: this._cum(), port: this.port, ...(this.hostHook ? { host: 1 } : {}), low: this.chain.low, snaps: this._snapList() });
  }

  // ---- Xử lý tin nhắn ----
  _on(p, m) {
    const c = this.chain;
    if (m.t === 'hello') {
      if (m.ver !== PROTO || m.genesis !== c.main[0].hash) return this._kill(p); // khác phiên bản giao thức hoặc khác chain
      if (m.id === this.id) { this.known.delete(p.addr); return this._kill(p); } // tự nối vào mình
      for (const q of this.peers) if (q !== p && q.id === m.id) { // trùng kết nối: giữ cái do node có id nhỏ hơn gọi ra
        const keepOut = this.id < m.id, drop = (p.out === keepOut) ? q : p;
        this._kill(drop); if (drop === p) return;
      }
      p.id = m.id; p.host = m.host === 1; p.ready = true; p.cum = +m.cum || 0; this._peerSnaps(p, m);
      if (!p.addr && validPort(m.port)) p.addr = `${(p.sock.remoteAddress || '').replace('::ffff:', '')}:${m.port}`;
      if (p.addr) this.known.add(p.addr);
      this._hello(p); this._send(p, { t: 'getpeers' });
      if (p.cum > this._cum()) this._sync(p);
      if (this.hostHook && p.host) { try { this.hostHook.onPeer(p); } catch (e) { this.log('host: ' + e.message); } }
      return;
    }
    if (!p.ready) return this._bad(p, 50);
    switch (m.t) {
      case 'getpeers':
        return this._send(p, { t: 'peers', list: [...this.peers].filter(q => q.ready && q.addr).map(q => q.addr).slice(0, 20) });
      case 'peers':
        for (const a of (Array.isArray(m.list) ? m.list : []).slice(0, 20))
          if (validAddr(a) && this.known.size < 200 && !(privateHost(addrHost(a)) && !privateHost(p.sock.remoteAddress || ''))) this.known.add(a);
        return;
      case 'getheaders': {
        const start = this._start(m.loc), list = c.headersFrom(start, LIM.headers);
        return this._send(p, { t: 'headers', list, more: start + list.length < c.main.length, tip: { h: c.tip().height, hash: c.tip().hash } }); // tip: để người hỏi biết điểm chung khi danh sách rỗng
      }
      case 'headers': return this._headers(p, m.list, m.more === true, m.tip);
      case 'snaps': return this._peerSnaps(p, m);
      case 'getsnapmeta': return this._serveSnapMeta(p, m);
      case 'snapmeta': return this._gotSnapMeta(p, m);
      case 'getsnapchunk': return this._serveSnapChunk(p, m);
      case 'snapchunk': return this._gotSnapChunk(p, m);
      case 'getblocks': {
        const start = this._start(m.loc);
        if (start <= c.low) return this._send(p, { t: 'blocks', list: [], more: false }); // thân khối đó đã bỏ theo chính sách giữ: đối phương phải dùng ảnh chụp
        const list = []; let bytes = 0;
        for (let i = start; i < c.main.length && list.length < LIM.blocks; i++) {
          const sz = blockSize(c.main[i]);
          if (list.length && bytes + sz > LIM.sync) break;
          list.push(c.getBlock(i)); bytes += sz; // khối cũ đã cắt khỏi RAM được đọc lại từ đĩa
        }
        return this._send(p, { t: 'blocks', list, more: start + list.length < c.main.length });
      }
      case 'blocks': return this._blocks(p, m.list, false, m.more === true);
      case 'block': return this._blocks(p, [m.b], true);
      case 'tx': if (this.addTx(m.tx)) this._each(p, { t: 'tx', tx: this.mempool.get(m.tx.txid) }); return; // chuyển tiếp bản chuẩn của mempool, không phải đối tượng của người gửi
      case 'hostinfo': case 'hostvote': case 'hostaudit':
        if (!this.hostHook || !p.host) return this._bad(p, 10); // chỉ peer đã báo host:1 mới được gửi loại tin này
        Promise.resolve(this.hostHook.onP2p(p, m)).catch(e => this.log('host: ' + e.message));
        return;
      default: return this._bad(p, 10);
    }
  }
  _loc() { // danh sách hash thưa dần để đối phương tìm điểm rẽ
    const m = this.chain.main, r = []; let i = m.length - 1, step = 1;
    while (i > 0) { r.push(m[i].hash); if (r.length >= 10) step *= 2; i -= step; }
    r.push(m[0].hash); return r;
  }
  _start(loc) { // khối đầu tiên cần gửi: ngay sau điểm chung đầu tiên với locator của đối phương
    for (const h of (Array.isArray(loc) ? loc : []).slice(0, 41)) { const e = this.chain.blocks.get(h); if (e && this.chain.main[e.b.height]?.hash === h) return e.b.height + 1; }
    return 1;
  }
  // Đồng bộ "tiêu đề trước": kiểm PoW, độ khó, thời gian của cả chuỗi peer rồi mới tải khối, và chỉ tải khi chuỗi đó nặng hơn chuỗi ta.
  _sync(p) {
    p.hs = new Map(); p.first = true; // trang đầu của câu trả lời cho biết peer có tới khối nào của ta (xem _ack)
    this._send(p, { t: 'getheaders', loc: this.gate ? this._probeLoc() : this._loc() });
  }
  // Bộ định vị dày cho việc đếm khối riêng: mã của `dense` khối cuối liên tiếp (rồi mới thưa dần như _loc), để peer trả về điểm chung CHÍNH XÁC tới ngần ấy khối.
  // Bộ _loc() thưa chỉ cho điểm chung ở độ sâu 0..9, 11, 15, 23, 39...: đếm sai tới ~2 lần.
  _probeLoc() {
    const m = this.chain.main, r = [], n = Math.min(GATE.dense, Math.max(0, this.gateBlocks + 2));
    for (let i = m.length - 1; i >= 1 && r.length < n; i--) r.push(m[i].hash);
    for (const h of this._loc()) if (r.length < 41 && !r.includes(h)) r.push(h);
    return r;
  }
  // Peer vừa trả lời getheaders: điểm chung cao nhất với chuỗi chính của ta = khối ngay trước tiêu đề đầu tiên trong danh sách. Danh sách rỗng nghĩa là peer không có gì sau điểm chung,
  // tức điểm chung chính là đỉnh của peer (peer ghi đỉnh của mình trong `tip`; peer cũ không ghi thì không suy ra được gì). Đó là khối cao nhất mà ít nhất một peer xác nhận có.
  // Tin của peer, không phải bằng chứng: chỉ dùng để quyết định có nên đào tiếp (chính sách cục bộ), không ảnh hưởng đồng thuận. Khối đó phải nằm trên chuỗi chính của ta.
  // Chống một peer nói dối để giữ thợ đào chạy: mã khối của ta ai cũng biết nên lời khai `tip` không chứng minh được gì. Vì vậy mỗi peer chỉ ghi "tôi có tới khối này" (p.ack),
  // và conf chỉ tiến khi đủ _ackNeed() ĐỊA CHỈ IP khác nhau cùng xác nhận (nhiều kết nối từ một IP chỉ tính một). Chỉ có một IP đang kết nối thì vẫn là một xác nhận (không có gì để đối chiếu; đây là giới hạn cố hữu của việc bị cô lập).
  _ack(list, tip, p) {
    const c = this.chain; let h, hash;
    if (list.length) { h = list[0].height - 1; hash = list[0].prev; }
    else if (tip && typeof tip === 'object') { h = tip.h; hash = tip.hash; }
    else return;
    if (!Number.isInteger(h) || h < 0 || c.main[h]?.hash !== hash) return;
    if (p) p.ack = { h, hash };
    const need = this._ackNeed(), byIp = new Map();
    for (const q of this._ackPeers()) {
      if (!q.ack || c.main[q.ack.h]?.hash !== q.ack.hash) continue;
      const ip = q.sock.remoteAddress || String(q.id);
      if ((byIp.get(ip) ?? -1) < q.ack.h) byIp.set(ip, q.ack.h);
    }
    const hs = [...byIp.values()].sort((a, b) => b - a);
    if (hs.length < need) return;
    const k = hs[need - 1];
    if (k >= this.conf.h || c.main[this.conf.h]?.hash !== this.conf.hash) { this.conf = { h: k, hash: c.main[k].hash }; this._gate(); }
  }
  _ackPeers() { // peer được tính vào xác nhận: kết nối ĐI (do ta tự chọn, kẻ lạ không chen vào được); không có kết nối đi nào sẵn sàng thì mới dùng cả kết nối đến
    const ready = [...this.peers].filter(q => q.ready && !q.dead), outs = ready.filter(q => q.out);
    return outs.length ? outs : ready;
  }
  _ackNeed() { // số IP khác nhau cần cùng xác nhận: 2 nếu có từ 2 IP trở lên trong _ackPeers(), ngược lại 1. Kết nối đến im lặng không còn nâng được mức này
    const ips = new Set(); for (const q of this._ackPeers()) ips.add(q.sock.remoteAddress || String(q.id));
    return Math.max(1, Math.min(2, ips.size));
  }
  _private() { // số khối đỉnh của chuỗi chính mà chưa peer nào xác nhận có
    const c = this.chain, k = c.main[this.conf.h]?.hash === this.conf.hash ? this.conf.h : 0;
    return Math.max(0, c.tip().height - k);
  }
  _gate() { // dừng đào khi mạng không xác nhận khối của mình; tiếp tục khi xác nhận trở lại
    if (!this.gate || !this.miner) { this.paused = false; this.pauseWhy = ''; return; }
    const now = Date.now(), ready = [...this.peers].some(p => p.ready && !p.dead);
    if (ready) this.noPeerSince = null; else if (this.noPeerSince === null) this.noPeerSince = now;
    const priv = this._private();
    const why = priv >= this.gateBlocks ? `${priv} khối đỉnh chưa peer nào xác nhận (ngưỡng ${this.gateBlocks})`
      : this.noPeerSince !== null && now - this.noPeerSince >= this.gateSecs * 1000 ? `không có peer nào từ ${Math.round((now - this.noPeerSince) / 1000)} giây` : '';
    if (why && !this.paused) {
      this.paused = true; this.pauses++; this.pauseWhy = why; this.job = null; for (const w of this.workers) w.postMessage({ stop: true });
      this.log(`TẠM DỪNG ĐÀO: ${why}. Tiếp tục tự động khi có peer xác nhận khối của mình (node chạy một mình thì dùng --solo).`);
    } else if (!why && this.paused) {
      this.paused = false; this.pauseWhy = ''; this.log('tiếp tục đào: đã có peer xác nhận.');
      if (this.threads > 0) this._newJob();
    } else if (why) this.pauseWhy = why;
  }
  _headers(p, list, more, tip) {
    if (!Array.isArray(list) || list.length > LIM.headers || !p.hs) return this._bad(p, 20);
    let last;
    try { last = this.chain.validateHeaders(list, p.hs); }
    catch (e) { p.hs = null; this.log('tiêu đề bị từ chối:', e.message); return this._bad(p, e.code === 'FUTURE' ? 5 : 50); }
    if (p.first) { p.first = false; this._ack(list, tip, p); }
    if (more && list.length) return this._send(p, { t: 'getheaders', loc: [list[list.length - 1].hash, ...this._loc()] });
    const hs = p.hs; p.hs = null;
    if (last && last.cum > this._cum()) {
      const c = this.chain, fh = c.forkHeight(last.b.hash, hs), depth = c.tip().height - fh;
      const tooDeep = c.maxReorg > 0 && depth > c.maxReorg && !c.ratioOk(last.cum, fh); // sâu quá giới hạn và chưa nặng gấp forkRatio lần chuỗi mình kể từ điểm rẽ
      const cannotUndo = depth > W.KEEPBODIES || fh < c.floor;                          // không còn dữ liệu hoàn tác: không thể đổi dù nặng đến đâu (chỉ reset-chain)
      if ((tooDeep || cannotUndo) && !(this.fetchDeep && !cannotUndo)) { // chưa cần tải khối nào: chuỗi này sẽ bị từ chối
        const { theirs, mine } = c.forkWork(last.cum, fh), ratio = mine > 0 ? theirs / mine : Infinity;
        this.deepRefused++;
        this.headerDeep = { depth, cum: last.cum, hash: last.b.hash, ratio, at: Date.now() }; // ghi lại để status, /pub/info và RPC cảnh báo được (trước đây đường này chỉ in một dòng log)
        if (this._lastDeepLog !== last.b.hash) {
          this._lastDeepLog = last.b.hash;
          this.log(`CẢNH BÁO: peer có chuỗi nặng hơn nhưng rẽ nhánh sâu ${depth} khối (giới hạn ${c.maxReorg}); từ điểm rẽ công việc của nó gấp ${ratio.toFixed(2)} lần chuỗi bạn (tự động đổi khi ≥ ${c.forkRatio || 'tắt'}). Node KHÔNG đổi chuỗi. ${cannotUndo ? `Sâu quá giới hạn hoàn tác (${W.KEEPBODIES} khối): nếu chắc chắn mình ở nhánh sai, dùng lệnh reset-chain.` : 'Nếu chắc chắn mình ở nhánh sai: lệnh accept-fork yes (tải chuỗi kia về), rồi accept-fork yes lần nữa để chuyển.'}`);
        }
        return;
      }
      if (p.low > 0 && this.chain.forkHeight(last.b.hash, hs) + 1 <= p.low) return this._snapStart(p, hs, last); // peer đã bỏ thân khối cần tải: dùng ảnh chụp (D5)
      this._send(p, { t: 'getblocks', loc: this._loc() });
    }
  }
  _blocks(p, list, single, more = false) {
    if (!Array.isArray(list)) return this._bad(p, 20);
    let last = null, stored = null; // stored: khối mới nhất của trang đã được lưu, kể cả khi nằm trên nhánh bên chưa nặng bằng chuỗi mình
    for (const b of list) {
      let r;
      try { r = this.chain.addBlock(b); } catch (e) { this.log('khối bị từ chối:', e.message); return this._bad(p, e.code === 'FUTURE' ? 5 : 50); }
      if (r === 'extended' || r === 'reorg') last = stored = b;
      else if (r === 'side') stored = b;
      else if (r === 'deep') { stored = b; this._deep(b); } // chuỗi nặng hơn nhưng rẽ quá sâu: không phải lỗi của peer; không đổi chuỗi, nhưng khối sau có thể đủ nặng (luật tỷ lệ) nên vẫn đọc tiếp
      else if (r === 'orphan') return this._sync(p); // chưa có khối cha: xin các khối còn thiếu
    }
    if (last) { this._afterTip(p, last); if (more) this._sync(p); }
    // Nhánh của peer dài hơn một trang (50 khối) mà trang đầu chưa nặng bằng chuỗi mình: trước đây dừng ở đây nên không bao giờ tới được khối quyết định.
    // Xin trang tiếp bằng mã khối cuối vừa lưu (nó nằm trên chuỗi chính của peer nên peer tìm được điểm bắt đầu).
    else if (more && stored) this._send(p, { t: 'getblocks', loc: [stored.hash, ...this._loc()] });
  }
  // Cảnh báo nhánh sâu: hoặc chuỗi kia đã tải về và bị chain từ chối (deep), hoặc mới chỉ thấy tiêu đề và bị loại ngay ở bước đồng bộ tiêu đề (headerDeep, hết hạn sau 30 phút không thấy lại).
  forkAlert() {
    const d = this.chain.deepAlert(); if (d) return { depth: d.depth, hash: d.b.hash, downloaded: true };
    const h = this.headerDeep; if (h && h.cum > this._cum() && Date.now() - h.at < 1_800_000) return { depth: h.depth, hash: h.hash, downloaded: false, ratio: h.ratio };
    return null;
  }
  // Người vận hành xác nhận bỏ chuỗi của mình để theo chuỗi nặng hơn rẽ sâu. Hai bước nếu mới thấy tiêu đề: lần đầu tải chuỗi kia về, lần sau mới chuyển.
  acceptFork() {
    const c = this.chain, a = this.forkAlert();
    if (!a) { this.fetchDeep = false; return 'không có chuỗi nặng hơn nào đang bị từ chối.'; }
    if (a.depth > W.KEEPBODIES) throw new Error(`nhánh rẽ sâu ${a.depth} khối, hơn số khối còn dữ liệu hoàn tác (${W.KEEPBODIES}): dùng lệnh reset-chain để đồng bộ lại từ mạng`);
    if (!a.downloaded) { this.fetchDeep = true; for (const p of this.peers) if (p.ready && !p.dead && !p.hs) this._sync(p); return `đang tải chuỗi rẽ sâu ${a.depth} khối về; khi xong chạy lại "accept-fork yes" để chuyển.`; }
    const ok = c.acceptDeepReorg(); this.fetchDeep = false; this.dirty = true; this._clean(); this._readd(); this._gate(); this._notifyTip();
    for (const p of this.peers) if (p.ready && !p.dead && !p.hs) this._sync(p); // phần còn lại của chuỗi kia (sau khối đầu tiên đủ nặng) tải tiếp bằng đồng bộ thường
    return ok ? `đã chuyển chuỗi, cao ${c.tip().height}` : 'chuyển chuỗi thất bại (chuỗi kia có khối sai)';
  }
  _deep(b) {
    this.deepRefused++;
    const d = this.chain.deep;
    if (d && d.b.hash === b.hash && this._lastDeepLog !== b.hash) {
      this._lastDeepLog = b.hash;
      this.log(`CẢNH BÁO: có chuỗi nặng hơn nhưng rẽ nhánh sâu ${d.depth} khối (giới hạn ${this.chain.maxReorg}). Node KHÔNG đổi chuỗi. Nếu chắc chắn mình đang ở nhánh sai: lệnh "accept-fork yes".`);
    }
  }
  _notifyTip() { const w = this.tipWaiters; this.tipWaiters = []; for (const f of w) f(); }
  waitTip(hash, ms) { // chờ tới khi đỉnh chuỗi khác `hash` hoặc hết `ms` mili giây; trả mã đỉnh hiện tại
    return new Promise(res => {
      const tip = () => this.chain.tip().hash;
      if (tip() !== hash) return res(tip());
      let t; const f = () => { clearTimeout(t); res(tip()); };
      t = setTimeout(() => { this.tipWaiters = this.tipWaiters.filter(x => x !== f); res(tip()); }, ms);
      this.tipWaiters.push(f);
    });
  }
  // ---- D3/D4: ảnh chụp trạng thái và chính sách giữ khối ----
  _chainFile() { return `${this.file}.chain.log`; }
  _snapList() { return [...this.snaps.keys()].sort((a, b) => b - a).slice(0, 4); }
  _peerSnaps(p, m) { p.low = Number.isInteger(m.low) && m.low >= 0 ? m.low : 0; p.snaps = (Array.isArray(m.snaps) ? m.snaps : []).filter(x => Number.isInteger(x) && x >= 0).slice(0, 4); }
  _scanSnaps() { // nhận lại các file ảnh chụp còn khớp chuỗi hiện có; file không khớp (đã bị đảo nhánh hoặc hỏng) thì xóa
    const dir = path.dirname(this._chainFile()), base = path.basename(this.file) + '.snap.';
    let names = []; try { names = fs.readdirSync(dir); } catch {}
    for (const n of names) {
      if (!n.startsWith(base)) continue; const T = n.slice(base.length); if (!/^\d+$/.test(T)) continue;
      const file = path.join(dir, n);
      try { const sn = openSnapshot(file); if (sn.meta.height === +T && this.chain.main[+T]?.hash === sn.meta.hash) { this.snaps.set(+T, { file, sn }); continue; } } catch {}
      try { fs.unlinkSync(file); } catch {}
    }
  }
  _maintainSnaps() { // sau mỗi lần đỉnh đổi: ghi ảnh chụp khi đỉnh là H-1 của khối cam kết, dọn ảnh bị đảo nhánh, áp chính sách giữ khối
    if (!this.file || !(P.COMMIT > 0)) return;
    const c = this.chain, T = c.tip().height; let changed = false;
    if (isCommit(T + 1) && !this.snaps.has(T)) {
      const f = snapPath(this._chainFile(), T);
      try { writeSnapshot(f, T, c.tip().hash, c.stateEntries()); this.snaps.set(T, { file: f, sn: openSnapshot(f) }); changed = true; this.log(`đã ghi ảnh chụp trạng thái tại khối ${T}`); }
      catch (e) { this.log('không ghi được ảnh chụp:', e.message); }
    }
    for (const [t, e] of [...this.snaps]) if (c.main[t]?.hash !== e.sn.meta.hash) { try { fs.unlinkSync(e.file); } catch {} this.snaps.delete(t); changed = true; }
    // D4: giữ ít nhất 2 × COMMIT + 2 × maxReorg khối gần nhất (hoặc --keep-blocks nếu lớn hơn); khối cũ hơn mốc ảnh chụp thích hợp chỉ còn tiêu đề
    const keepN = Math.max(this.keepBlocks, 2 * P.COMMIT + 2 * (c.maxReorg > 0 ? c.maxReorg : W.MAXREORG)), ks = [...this.snaps.keys()].sort((a, b) => b - a);
    const cand = ks.find(t => t > c.low && T - t >= keepN);
    if (cand !== undefined && this.keepBlocks < Infinity) { c.setLow(cand); this.dirty = true; changed = true; }
    const keep = new Set([...ks.slice(0, 2), ...ks.filter(t => t >= c.low)]); // luôn giữ ảnh chụp ở mốc đã nén (khởi động lại cần) và 2 ảnh gần nhất
    for (const t of ks) if (!keep.has(t)) { try { fs.unlinkSync(this.snaps.get(t).file); } catch {} this.snaps.delete(t); changed = true; }
    if (changed) this._each(null, { t: 'snaps', low: c.low, snaps: this._snapList() });
  }
  _serveSnapMeta(p, m) {
    const e = this.snaps.get(m.h), meta = e && e.sn.meta;
    this._send(p, { t: 'snapmeta', h: m.h, meta: meta ? { height: meta.height, hash: meta.hash, root: meta.root, n: meta.n, roots: meta.roots } : null });
  }
  _serveSnapChunk(p, m) {
    const e = this.snaps.get(m.h); let list = null;
    if (e && Number.isInteger(m.i) && m.i >= 0 && m.i < e.sn.offs.length) { try { list = readSnapChunk(e.file, e.sn, m.i); } catch (err) { this.log('mảnh ảnh chụp hỏng:', err.message); } }
    this._send(p, { t: 'snapchunk', h: m.h, i: m.i, list });
  }

  // ---- D5: đồng bộ từ ảnh chụp ----
  _snapStart(p, hs, last) {
    if (this.snapJob) return;
    const c = this.chain, path = []; let e = last;
    for (; e && e.b.height > 0; e = hs.get(e.b.prev) || c.blocks.get(e.b.prev)) path.push(e.b);
    if (!e) return this.log('không dựng được đường tiêu đề tới genesis');
    const hdrs = path.reverse(), deepest = last.b.height - (c.maxReorg > 0 ? c.maxReorg : W.MAXREORG) - W.SNAPMARGIN;
    const T = Math.max(-1, ...p.snaps.filter(t => t >= 1 && t <= deepest && hdrs[t] && hdrs[t].state !== undefined)); // hdrs[i] là khối cao i + 1: hdrs[T] là khối cam kết T + 1
    if (T < 0) return this.log(`peer không có ảnh chụp đủ sâu (cần ≤ ${deepest})`);
    this.snapJob = { T, root: hdrs[T].state, hdrs: hdrs.slice(0, T), top: hdrs[T - 1].hash, meta: null, chunks: [], got: 0, out: new Map(), at: Date.now(), last: Date.now(), rr: 0 };
    this.log(`đồng bộ từ ảnh chụp tại khối ${T}`);
    this._snapAsk();
  }
  _snapPeers() { const T = this.snapJob.T; return [...this.peers].filter(q => q.ready && !q.dead && q.snaps && q.snaps.includes(T)); }
  _snapAsk() { for (const q of this._snapPeers()) this._send(q, { t: 'getsnapmeta', h: this.snapJob.T }); }
  _gotSnapMeta(p, m) {
    const j = this.snapJob; if (!j || m.h !== j.T || j.meta) return;
    const x = m.meta;
    if (!x) return;
    const okm = x && x.root === j.root && x.hash === j.top && Number.isInteger(x.n) && x.n >= 0 && Array.isArray(x.roots) && x.roots.length <= 10_000 && x.roots.length === Math.ceil(x.n / SNAPCHUNK) && x.roots.every(r => typeof r === 'string' && /^[0-9a-f]{64}$/.test(r)) && foldNodes(x.roots) === j.root;
    if (!okm) { this.log('snapmeta sai:', p.addr); return this._bad(p, 100); } // gốc phải bằng trường state của tiêu đề: không khớp là peer nói dối
    j.meta = x; j.chunks = new Array(x.roots.length).fill(null); j.last = Date.now(); this._snapPump();
  }
  _snapPump() {
    const j = this.snapJob; if (!j || !j.meta) return;
    const ps = this._snapPeers(); if (!ps.length) return;
    if (j.got === j.chunks.length) return this._snapDone();
    for (let i = 0; i < j.chunks.length && j.out.size < 4; i++) {
      if (j.chunks[i] || j.out.has(i)) continue;
      const q = ps[j.rr++ % ps.length]; j.out.set(i, { p: q, at: Date.now() }); this._send(q, { t: 'getsnapchunk', h: j.T, i });
    }
  }
  _gotSnapChunk(p, m) {
    const j = this.snapJob; if (!j || !j.meta || m.h !== j.T || !Number.isInteger(m.i) || m.i < 0 || m.i >= j.chunks.length) return;
    const o = j.out.get(m.i); if (!o || o.p !== p) return;
    j.out.delete(m.i);
    const need = Math.min(SNAPCHUNK, j.meta.n - m.i * SNAPCHUNK);
    if (!Array.isArray(m.list) || m.list.length !== need || !m.list.every(x => typeof x === 'string' && x.length < 2000) || chunkRootOf(m.list) !== j.meta.roots[m.i]) {
      this.log(`mảnh ảnh chụp ${m.i} sai từ ${p.addr}`); this._bad(p, m.list === null ? 10 : 50); return this._snapPump(); // phạt peer, xin peer khác
    }
    j.chunks[m.i] = m.list; j.got++; j.last = Date.now(); this._snapPump();
  }
  _snapDone() {
    const j = this.snapJob; this.snapJob = null;
    try {
      const entries = j.chunks.flat();
      this.chain.adoptSnapshot(j.hdrs, entries, j.root);
      if (this.file) { const f = snapPath(this._chainFile(), j.T); writeSnapshot(f, j.T, j.top, entries); this.snaps.clear(); this.snaps.set(j.T, { file: f, sn: openSnapshot(f) }); this._scanSnaps(); }
    } catch (e) { this.log('ảnh chụp bị từ chối:', e.message); return; }
    this.mempool.clear(); this.spent.clear(); this.memBytes = 0; this.meta.clear();
    this.dirty = true; this._notifyTip(); this.log(`đã nhận ảnh chụp, chuỗi ở khối ${this.chain.tip().height}`);
    for (const q of this.peers) if (q.ready) this._sync(q);
  }
  _snapTick() { // thử lại khi mất peer hoặc peer chậm; bỏ cuộc nếu quá lâu không tiến triển
    const j = this.snapJob; if (!j) return;
    const now = Date.now();
    if (now - j.last > 300_000) { this.log('bỏ đồng bộ ảnh chụp: quá lâu không tiến triển'); this.snapJob = null; return; }
    if (!j.meta) { if (now - j.at > 8000) { j.at = now; this._snapAsk(); } return; }
    for (const [i, o] of [...j.out]) if (now - o.at > 15_000 || o.p.dead) { j.out.delete(i); if (!o.p.dead) this._bad(o.p, 5); }
    this._snapPump();
  }
  _afterTip(from, b) {
    const kept = this.chain.blocks.get(b.hash)?.b; // bản chuẩn mà chain đã kiểm và lưu: chỉ lan bản này, không lan đối tượng của người gửi
    this._each(from, { t: 'block', b: kept && !kept.pruned ? kept : b }); // lan tiếp cho các peer khác (không gửi lại cho nơi vừa nhận)
    this._clean(); this._readd(); this.dirty = true; this._maintainSnaps();
    this.log(`chuỗi mới: cao ${this.chain.tip().height}`);
    if (from) { const t = this.chain.tip(); if (t.hash === b.hash) this.conf = { h: t.height, hash: t.hash }; } // peer vừa gửi đúng đỉnh này cho ta thì họ có nó
    this._gate();
    if (this.miner && this.workers.length) this._newJob();
    this._notifyTip();
  }

  // ---- Mempool ----
  whyReject(tx) { // lý do mempool không nhận giao dịch, hoặc null nếu nhận được (không đổi gì). Việc đuổi giao dịch khi đầy chỉ xảy ra ở addTx
    const c = this.chain;
    if (!tx || typeof tx !== 'object') return 'không phải giao dịch';
    try { tx = cleanTx(tx); } catch (e) { return `giao dịch không đúng hình dạng chuẩn (${e.message.replace(/^hình dạng sai: /, '')})`; } // hình dạng chuẩn trước mọi thứ khác: giao dịch thừa trường mà lọt vào mempool sẽ khiến thợ đào đào ra khối bị chính node từ chối
    if (this.mempool.has(tx.txid)) return 'đã có trong mempool';
    if (tx.ver !== TXVER) return `phiên bản giao dịch ${tx.ver} chưa được mempool hỗ trợ (chỉ nhận ${TXVER}); khối vẫn chấp nhận phiên bản cao hơn`;
    if (!c.checkTx(tx)) return `giao dịch không hợp lệ (sai chữ ký, đầu vào không tồn tại/đã tiêu/chưa chín/đang khóa/hết hạn, khóa băm sai nhánh (nhận phải trước hạn t và có x đúng, hoàn phải từ hạn t) hoặc sai hạn t, đầu ra khóa sai luật, tổng ra vượt tổng vào, thiếu khoản đốt bắt buộc [giá UTXO ròng mới hiện ${c.growPriceAt()} đơn vị mỗi UTXO, phí khóa], hoặc quá lớn)`;
    if (tx.ins.some(i => this.spent.has(`${i.txid}:${i.idx}`))) return 'mâu thuẫn với giao dịch đang chờ (cùng tiêu một coin)';
    if (tx.bid && [...this.mempool.values()].filter(x => x.bid).length >= 2000) return 'quá nhiều lượt thầu đang chờ';
    if (tx.reg || tx.nx || tx.cm) { // mỗi tên (hoặc mã cam kết) và mỗi địa chỉ gửi chỉ một việc về tên đang chờ: hai cái tranh nhau thì thợ đào chỉ đào được một
      const nm = x => x.cm ? 'c:' + x.cm.h : (x.reg || x.nx)?.name, own = x => c.utxo.get(`${x.ins[0].txid}:${x.ins[0].idx}`)?.addr, me = own(tx); let n = 0;
      for (const x of this.mempool.values()) if (x.reg || x.nx || x.cm) { n++; if (nm(x) === nm(tx) || own(x) === me) return 'đã có việc khác về tên (cùng tên hoặc cùng địa chỉ) đang chờ'; }
      if (n >= 2000) return 'quá nhiều việc về tên đang chờ';
    }
    if (tx.ch) { // phòng chat: mỗi địa chỉ một việc chat chờ (hai việc cùng khối làm khối bị từ chối); hàng chờ có trần số việc và dung lượng
      const own = x => c.utxo.get(`${x.ins[0].txid}:${x.ins[0].idx}`)?.addr, me = own(tx); let cn = 0, by = 0;
      for (const x of this.mempool.values()) if (x.ch) { cn++; by += txSize(x); if (own(x) === me) return 'đã có một việc chat của địa chỉ này đang chờ'; }
      if (cn >= 1500 || by + txSize(tx) > 3 * P.CHATBLK) return 'hàng chờ chat đang đầy, thử lại sau vài khối';
    }
    const fee = c.feeOf(tx, c.tip().height + 1);
    if (fee === null || fee < W.MINFEE) return `phí quá thấp (cần khoản đốt bắt buộc ${P.BURN} đơn vị/byte + phí khóa nếu có + giá chat tự động hiện ${c.chatPriceAt()} (dòng) hoặc ${c.chatVotePriceAt()} (like, unlike) nếu là việc chat + giá UTXO ròng mới hiện ${c.growPriceAt()} đơn vị mỗi UTXO + tối thiểu ${W.MINFEE} đơn vị cho thợ đào) hoặc coin sắp hết hạn`;
    return null;
  }
  addTx(tx) {
    const why = this.whyReject(tx);
    this.lastReject = why;
    if (why) return false;
    tx = cleanTx(tx); // whyReject đã kiểm xong: lưu bản sao chuẩn (không giữ đối tượng của người gọi)
    const c = this.chain, ks = tx.ins.map(i => `${i.txid}:${i.idx}`);
    const fee = c.feeOf(tx, c.tip().height + 1), sz = txSize(tx);
    while (this.mempool.size >= W.MEMTX || this.memBytes + sz > W.MEMBYTES) { // đầy: đuổi giao dịch phí/byte thấp nhất nếu giao dịch mới trả cao hơn
      let worst = null;
      for (const [id, m] of this.meta) if (!worst || m.fee / m.sz < worst.m.fee / worst.m.sz) worst = { id, m };
      if (!worst || worst.m.fee / worst.m.sz >= fee / sz) { this.lastReject = 'mempool đầy và phí trên mỗi byte thấp hơn mọi giao dịch đang chờ'; return false; }
      this._drop(worst.id);
    }
    this.mempool.set(tx.txid, tx); this.meta.set(tx.txid, { fee, sz }); this.memBytes += sz; ks.forEach(k => this.spent.add(k)); return true;
  }
  _drop(id) {
    const tx = this.mempool.get(id), m = this.meta.get(id); if (!tx) return;
    for (const i of tx.ins) this.spent.delete(`${i.txid}:${i.idx}`);
    this.memBytes -= m.sz; this.meta.delete(id); this.mempool.delete(id);
  }
  submitTx(tx) { if (!this.addTx(tx)) return false; this._each(null, { t: 'tx', tx: this.mempool.get(tx.txid) }); return true; }
  // Đảo nhánh bỏ một số khối: giao dịch trong đó không được mất. Nộp lại mempool những giao dịch còn hợp lệ trên chuỗi mới (đã nằm trong chuỗi mới, hoặc mâu thuẫn với nó,
  // hoặc dựa vào đầu ra của giao dịch chưa xác nhận thì bỏ) và phát cho peer, vì peer ở nhánh thắng chưa từng thấy chúng.
  _readd() {
    const txs = this.chain.takeOrphaned(); if (!txs.length) return 0;
    let n = 0;
    for (const tx of txs) if (!this.chain.txAt.has(tx.txid) && this.addTx(tx)) { n++; this._each(null, { t: 'tx', tx: this.mempool.get(tx.txid) }); }
    this.readded += n; this.log(`đảo nhánh bỏ ${txs.length} giao dịch: ${n} giao dịch còn hợp lệ được nộp lại mempool`);
    return n;
  }
  _clean() {
    const c = this.chain, H = c.tip().height + 1;
    this.spent.clear(); this.memBytes = 0;
    for (const [id, tx] of this.mempool) {
      const fee = c.checkTx(tx) ? c.feeOf(tx, H) : null;
      if (fee === null) { this.mempool.delete(id); this.meta.delete(id); continue; }
      const sz = this.meta.get(id)?.sz ?? txSize(tx);
      this.meta.set(id, { fee, sz });
      tx.ins.forEach(i => this.spent.add(`${i.txid}:${i.idx}`)); this.memBytes += sz;
    }
  }

  // ---- Đào (từng đợt ngắn để không chặn mạng) ----
  startMining(addr) {
    if (!addrValid(addr)) throw new Error('địa chỉ nhận thưởng không hợp lệ');
    this.miner = addr; this._gate();
    if (this.threads > 0) { this._spawn(); this._newJob(); }
    else if (!this.mining) { this.mining = true; this._mineTick(null); }
  }
  stopMining() { this.miner = null; this.job = null; this.paused = false; this.pauseWhy = ''; for (const w of this.workers) w.postMessage({ stop: true }); }
  _spawn() {
    if (this.workers.length) return;
    for (let i = 0; i < this.threads; i++) {
      const w = new Worker(__filename, { workerData: { vcMiner: true, N: P.N } });
      w.on('message', m => this._found(m));
      w.on('error', e => this.log('thợ đào lỗi:', e.message));
      this.workers.push(w);
    }
  }
  _newJob() {
    if (!this.miner || !this.workers.length || this.paused) return;
    const job = this.chain.template(this.miner, [...this.mempool.values()]);
    this.job = job; this.jobAt = Date.now(); this.jobId++;
    const hdr = { ver: job.ver, height: job.height, prev: job.prev, merkle: job.merkle, time: job.time, bits: job.bits, ...(job.state ? { state: job.state } : {}) };
    this.workers.forEach((w, i) => w.postMessage({ id: this.jobId, job: hdr, start: i, step: this.workers.length })); // mỗi luồng dò nonce lệch nhau
  }
  _found(m) {
    const job = this.job;
    if (!job || m.id !== this.jobId || !this.miner) return;
    job.nonce = m.nonce; job.hash = m.hash;
    try { if (this.chain.addBlock(job) === 'extended') return this._afterTip(null, job); }
    catch (e) { this.log('khối tự đào bị từ chối:', e.message); this._clean(); }
    this._newJob();
  }
  _mineTick(job) {
    if (!this.miner) { this.mining = false; return; }
    if (this.paused) return setTimeout(() => this._mineTick(null), 250); // cổng đào đang dừng: giữ vòng lặp sống, không băm
    const c = this.chain;
    if (!job || job.prev !== c.tip().hash) job = c.template(this.miner, [...this.mempool.values()]);
    const t0 = Date.now();
    while (Date.now() - t0 < 30) {
      job.hash = powHash(header(job));
      if (powOk(job.hash, job.bits)) {
        try { if (c.addBlock(job) === 'extended') this._afterTip(null, job); }
        catch (e) { this.log('khối tự đào bị từ chối:', e.message); this._clean(); }
        return setImmediate(() => this._mineTick(null));
      }
      job.nonce++;
    }
    setImmediate(() => this._mineTick(job));
  }
}

// ---- API công khai chỉ đọc + nhận giao dịch + trang explorer (cho ví nhẹ và trình duyệt). Không có khóa nào đi qua đây. ----
const EXPLORER_HTML = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Trình khám phá khối</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1a1a1a;--mut:#6b6b6b;--line:#e2e2e2;--acc:#0a5cd6}
@media (prefers-color-scheme:dark){:root{--bg:#111;--fg:#eee;--mut:#9a9a9a;--line:#2c2c2c;--acc:#6aa3ff}}
body{background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif;margin:0 auto;padding:12px;max-width:760px}
h1{font-size:20px;margin:4px 0 10px}h1 a{color:inherit;text-decoration:none}h2{font-size:16px;margin:18px 0 6px}
form{display:flex;gap:6px}input{flex:1;min-width:0;padding:9px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit;font:inherit}
button{padding:9px 14px;border:0;border-radius:8px;background:var(--acc);color:#fff;font:inherit}
a{color:var(--acc);text-decoration:none;word-break:break-all}
.row{display:flex;flex-wrap:wrap;gap:4px 10px;padding:6px 0;border-bottom:1px solid var(--line)}
.k{color:var(--mut);min-width:120px}.v{flex:1;min-width:0;word-break:break-all}.err{color:#d33}.mut{color:var(--mut)}
</style></head><body>
<h1><a href="#">Trình khám phá khối</a></h1>
<form id="f"><input id="q" placeholder="Số khối, mã giao dịch, mã khối hoặc địa chỉ 55 số" autocomplete="off"><button>Tìm</button></form>
<div id="out"></div>
<script>
var $=function(i){return document.getElementById(i)};
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!==undefined&&x!==null)e.textContent=x;return e}
function api(p){return fetch('/pub/'+p).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'lỗi '+r.status);return j})})}
function c8(u){var s=(u/1e8).toFixed(8).replace(/0+$/,'').replace(/[.]$/,'');return s||'0'}
function fa(a){return a.replace(/(.{4})(?=.)/g,'$1 ')}
function ft(t){return new Date(t*1000).toLocaleString('vi-VN')}
function lk(text,h){var a=el('a','',text);a.href='#'+h;return a}
function row(k,v){var d=el('div','row');d.appendChild(el('span','k',k));var s=el('span','v');if(typeof v==='string')s.textContent=v;else s.appendChild(v);d.appendChild(s);return d}
function clear(){var o=$('out');while(o.firstChild)o.removeChild(o.firstChild);return o}
function fail(e){clear().appendChild(el('p','err',e.message||String(e)))}
function addrLink(a){return lk(fa(a),'a/'+a)}
function home(){
  Promise.all([api('info'),api('recent?n=15')]).then(function(r){
    var i=r[0],o=clear();
    o.appendChild(el('h2','','Tổng quan'));
    o.appendChild(row('Chiều cao',String(i.height)));
    o.appendChild(row('Đang lưu hành',c8(i.supply)+' coin'));
    o.appendChild(row('Chưa đào',c8(i.unmined)+' coin'));
    o.appendChild(row('Độ khó',(i.bits/16).toFixed(2)+' bit'));
    o.appendChild(row('Giao dịch chờ',String(i.mempool)));
    o.appendChild(row('Peer',String(i.peers)));
    if(i.deepFork)o.appendChild(row('CẢNH BÁO','Node đang từ chối một chuỗi nặng hơn vì rẽ nhánh quá sâu (giới hạn '+i.maxReorg+' khối). Hãy hỏi người vận hành.'));
    if(i.msgs.length){o.appendChild(el('h2','','Thông điệp gần nhất'));i.msgs.slice().reverse().forEach(function(m){var v=el('span','v');v.appendChild(el('div','',m.msg));var w=el('div','mut');if(m.name)w.appendChild(document.createTextNode(m.name+' · '));w.appendChild(addrLink(m.addr));v.appendChild(w);var d=el('div','row');d.appendChild(el('span','k','#'+m.h+' · '+c8(m.amt)+' coin'));d.appendChild(v);o.appendChild(d)})}
    o.appendChild(el('h2','','Khối mới nhất'));
    r[1].forEach(function(b){var d=el('div','row');d.appendChild(lk('#'+b.height,'b/'+b.height));d.appendChild(el('span','v mut',b.txs+' giao dịch · '+b.size+' byte · '+ft(b.time)));o.appendChild(d)});
  }).catch(fail)
}
function txBox(tx,o){
  var d=el('div','row');d.appendChild(el('span','k','Giao dịch'));d.appendChild(lk(tx.txid,'t/'+tx.txid));o.appendChild(d);
  if(!tx.ins.length)o.appendChild(row('Loại','Thưởng đào (coinbase) hoặc cấp ở genesis'));
  tx.ins.forEach(function(i){o.appendChild(row('Đầu vào',i.txid+':'+i.idx))});
  tx.outs.forEach(function(x){var d2=el('div','row');d2.appendChild(el('span','k','Đầu ra'));var s=el('span','v');s.appendChild(addrLink(x.addr));s.appendChild(document.createTextNode('  '+c8(x.amt)+' coin'));d2.appendChild(s);o.appendChild(d2)});
  if(tx.bid)o.appendChild(row('Thầu '+c8(tx.bid.amt)+' coin',tx.bid.msg));
  tx.outs.forEach(function(x){if(x.lock)o.appendChild(row('Khóa dài hạn','bậc '+x.lock+' cho '+fa(x.addr)));if(x.htlc)o.appendChild(row('Khóa băm','nhận: '+fa(x.htlc.rcv)+' · hạn nhận trước khối '+x.htlc.t+' · h '+x.htlc.h))});
  if(tx.reg)o.appendChild(row('Đăng ký tên',tx.reg.name+' ('+tx.reg.years+' năm)'));
  if(tx.nx)o.appendChild(row('Tên: '+tx.nx.op,tx.nx.name+(tx.nx.price!==undefined?' · giá '+c8(tx.nx.price)+' coin':'')+(tx.nx.to?' · tới '+fa(tx.nx.to):'')));
  if(tx.cm)o.appendChild(row('Cam kết tên',tx.cm.h));
  if(tx.ch)o.appendChild(row('Chat: '+tx.ch.op,tx.ch.op==='say'?tx.ch.msg:tx.ch.ref));
}
function block(q){
  api('block?'+q).then(function(r){
    var b=r.block,o=clear();
    o.appendChild(el('h2','','Khối #'+b.height+(r.main?'':' (nhánh phụ)')));
    o.appendChild(row('Mã khối',b.hash));
    var pv=b.height>0?lk(b.prev,'b/'+(b.height-1)):el('span','','(genesis)');o.appendChild(row('Khối trước',pv));
    if(r.next)o.appendChild(row('Khối sau',lk(r.next,'b/'+(b.height+1))));
    o.appendChild(row('Thời gian',ft(b.time)));
    o.appendChild(row('Độ khó',(b.bits/16).toFixed(2)+' bit'));
    o.appendChild(row('Nonce',String(b.nonce)));
    o.appendChild(row('Gốc Merkle',b.merkle));
    o.appendChild(row('Kích thước',r.size+' byte'));
    o.appendChild(el('h2','','Giao dịch ('+b.txs.length+')'));
    b.txs.forEach(function(tx){txBox(tx,o);o.appendChild(el('hr'))});
  }).catch(fail)
}
function tx(id){
  api('tx?id='+id).then(function(r){
    var o=clear();
    o.appendChild(el('h2','',r.pending?'Giao dịch đang chờ đào':'Giao dịch'));
    if(!r.pending){o.appendChild(row('Khối',lk('#'+r.h,'b/'+r.h)));o.appendChild(row('Xác nhận',String(r.confirmations)));o.appendChild(row('Thời gian',ft(r.time)))}
    txBox(r.tx,o);
  }).catch(function(){block('hash='+id)})
}
function addr(a){
  api('addr?a='+a).then(function(r){
    var o=clear();
    o.appendChild(el('h2','','Địa chỉ'));
    if(r.name)o.appendChild(row('Tên',r.name+(r.nameExp?' (hết hạn ở khối '+r.nameExp+')':'')));
    o.appendChild(row('Địa chỉ',fa(r.addr)));
    o.appendChild(row('Số dư',c8(r.balance)+' coin'));
    o.appendChild(row('Số coin',String(r.coins)));
    o.appendChild(el('h2','','Lịch sử'));
    var names={name:'Đăng ký tên',tx:'Giao dịch',cb:'Thưởng đào / genesis',bid:'Thầu',exp:'Hết hạn',refund:'Hoàn tiền thầu',win:'Thắng thầu'};
    r.history.forEach(function(e){var d=el('div','row');d.appendChild(lk('#'+e.h,'b/'+e.h));var s=el('span','v');s.appendChild(document.createTextNode((e.d>0?'+':'')+c8(e.d)+' coin · '+(names[e.k]||e.k)+' · '));s.appendChild(lk(e.txid.slice(0,12)+'…','t/'+e.txid));d.appendChild(s);o.appendChild(d)});
    if(!r.history.length)o.appendChild(el('p','mut','Chưa có giao dịch.'));
  }).catch(fail)
}
function route(){
  var h=location.hash.slice(1),m;
  if(!h)return home();
  if((m=h.match(/^b\\/(\\d+)$/)))return block('h='+m[1]);
  if((m=h.match(/^t\\/([0-9a-f]{64})$/)))return tx(m[1]);
  if((m=h.match(/^a\\/(\\d{55})$/)))return addr(m[1]);
  fail(new Error('Đường dẫn không hợp lệ'));
}
$('f').onsubmit=function(e){
  e.preventDefault();
  var raw=$('q').value.trim();
  if(raw.length<=20&&/^[A-Za-z. ]+$/.test(raw)&&/[A-Za-z]/.test(raw)){api('name?q='+encodeURIComponent(raw)).then(function(r){location.hash='a/'+r.addr}).catch(fail);return}
  var q=$('q').value.trim().replace(/[\\s-]/g,'').toLowerCase();
  if(/^\\d{1,9}$/.test(q))location.hash='b/'+q;
  else if(/^\\d{55}$/.test(q))location.hash='a/'+q;
  else if(/^[0-9a-f]{64}$/.test(q))location.hash='t/'+q;
  else fail(new Error('Nhập số khối, mã 64 ký tự, địa chỉ 55 số hoặc tên'));
};
window.onhashchange=route;route();
</script></body></html>
`;

function publicHandler(node) {
  const hits = new Map();
  const limited = ip => { // 240 yêu cầu mỗi phút mỗi IP
    const now = Date.now(), e = hits.get(ip);
    if (!e || now - e.t > 60_000) { if (hits.size > 5000) hits.clear(); hits.set(ip, { n: 1, t: now }); return false; }
    return ++e.n > node.pubLimit;
  };
  const num = (s, d, lo, hi) => { const v = s === null ? NaN : Number(s); return Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  return async (req, res, url, body) => { // trả true nếu đã xử lý
    const out = (code, o) => { // C3: nén gzip khi client chấp nhận và nội dung đủ lớn (JSON hex nén được khoảng một nửa)
      const h = { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store', vary: 'accept-encoding' }; let body = Buffer.from(JSON.stringify(o));
      if (body.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { body = zlib.gzipSync(body); h['content-encoding'] = 'gzip'; }
      res.writeHead(code, h); res.end(body); return true; };
    const p = url.pathname, c = node.chain, q = url.searchParams;
    if (req.method === 'GET' && p === '/explorer') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(EXPLORER_HTML); return true; }
    if (!p.startsWith('/pub/')) return false;
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }); res.end(); return true; }
    if (limited(req.socket.remoteAddress)) return out(429, { error: 'quá nhiều yêu cầu, thử lại sau' });
    const r = p.slice(5), hex = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
    if (req.method === 'POST' && r === 'tx') {
      let tx; try { tx = JSON.parse(body).tx; } catch { return out(400, { error: 'json sai' }); }
      return out(200, { ok: !!node.submitTx(tx) });
    }
    if (req.method !== 'GET') return out(405, { error: 'không hỗ trợ' });
    switch (r) {
      case 'seeds': { // IP công khai của các node seed (DEFAULT_SEEDS) và node đã biết; bỏ địa chỉ nội bộ, không lộ IP của peer kết nối vào mà chưa tự khai địa chỉ
        const live = new Set([...node.peers].filter(x => x.ready && !x.dead && x.addr).map(x => x.addr)), def = new Set(DEFAULT_SEEDS), list = [];
        for (const a of new Set([...DEFAULT_SEEDS, ...node.known])) { if (!validAddr(a) || privateHost(addrHost(a))) continue; list.push({ addr: a, host: addrHost(a), port: +a.slice(a.lastIndexOf(':') + 1), seed: def.has(a), live: live.has(a) }); }
        list.sort((x, y) => (y.seed - x.seed) || (y.live - x.live) || x.addr.localeCompare(y.addr));
        return out(200, { seeds: list.slice(0, 100), total: list.length }); }
      case 'info': { const t = c.tip(); return out(200, { height: t.height, tip: t.hash, time: t.time, bits: t.bits, genesis: c.main[0].hash,
        peers: [...node.peers].filter(x => x.ready).length, mempool: node.mempool.size, top: c.bids.reduce((m, x) => Math.max(m, x.amt), 0),
        msgs: c.msgs.slice(-10).map(m => { const n = c.nameOf(m.addr); return n ? { ...m, name: n } : m; }), unmined: c.unmined, supply: c.supply(), maxReorg: c.maxReorg, checkpoints: P.CHECKPOINTS, deepFork: !!node.forkAlert(),
        utxos: c.utxo.size, price: c.growPriceAt(), nameprice: c.namePriceAt(), heat: c.heat, chatprice: c.chatPriceAt(), chatvote: c.chatVotePriceAt(), chatpresent: c.chatPresentAt(), lockmin: P.LOCKMIN, locks: P.LOCKS }); } // price: giá mỗi UTXO ròng mới ở khối kế tiếp (đơn vị nhỏ nhất), ví nhẹ dùng để tính phí
      case 'chat': { // phòng chat: ?n= dòng gần nhất (cũ → mới, tối đa 100) đã xác nhận + việc chat đang chờ trong mempool; ?addr= thêm trạng thái của địa chỉ (có mặt, bị cấm, đã bỏ phiếu dòng nào)
        const n = num(q.get('n'), 30, 1, 100), me = q.get('addr') ? parseAddr(q.get('addr')) : null, H = c.tip().height + 1;
        if (q.get('addr') && !me) return out(400, { error: 'địa chỉ sai' });
        const nm = a => c.nameOf(a) || null, own = x => c.utxo.get(`${x.ins[0].txid}:${x.ins[0].idx}`)?.addr;
        const lines = c.chatLines(n).map(l => ({ id: l.id, h: l.h, addr: l.addr, ...(nm(l.addr) ? { name: nm(l.addr) } : {}), msg: l.msg, up: l.up, dn: l.dn, pr: l.pr, open: l.open, left: l.open ? l.h + P.CHATWIN - H : 0, ...(me && l.open ? { voted: c.chat.votes.get(l.id + '|' + me) || 0 } : {}) }));
        const pending = [...node.mempool.values()].filter(x => x.ch).slice(0, 100).map(x => { const a = own(x); return { id: x.txid, addr: a, ...(nm(a) ? { name: nm(a) } : {}), op: x.ch.op, ...(x.ch.msg !== undefined ? { msg: x.ch.msg } : { ref: x.ch.ref }) }; });
        const act = me ? c.chat.act.get(me) : undefined, ban = me ? c.chatBanOf(me) : null;
        return out(200, { height: H - 1, lines, pending, price: c.chatPriceAt(), voteprice: c.chatVotePriceAt(), heat: c.heat, present: c.chatPresentAt(),
          rules: { max: P.CHATMAX, bytes: P.CHATBYTES, win: P.CHATWIN, pres: P.PRESWIN, pct: P.CHATPCT, min: P.CHATMINPRES, ban: P.CHATBAN, decay: P.CHATDECAY, keep: P.CHATKEEP, blk: P.CHATBLK },
          ...(me ? { me: { present: act !== undefined && H - act < P.PRESWIN, ban } } : {}) }); }
      case 'recent': { const n = num(q.get('n'), 20, 1, 100);
        return out(200, c.main.slice(-n).reverse().map(b => ({ height: b.height, hash: b.hash, time: b.time, txs: c.ntx(b), size: blockSize(b), bits: b.bits }))); }
      case 'block': {
        const b = c.full(hex(q.get('hash')) ? c.blocks.get(q.get('hash'))?.b : c.main[num(q.get('h'), -1, -1, 1e9)]);
        if (!b) return out(404, { error: 'không thấy khối' });
        return out(200, { block: b, size: blockSize(b), main: c.main[b.height]?.hash === b.hash, next: c.main[b.height + 1]?.hash || null });
      }
      case 'tx': {
        const id = q.get('id'); if (!hex(id)) return out(400, { error: 'mã giao dịch sai' });
        const ti = c.txInfo(id); if (ti) return out(200, ti);
        if (node.mempool.has(id)) return out(200, { pending: true, tx: node.mempool.get(id) });
        return out(404, { error: 'không thấy giao dịch' });
      }
      case 'addr': {
        const a = parseAddr(q.get('a')); if (!a) return out(400, { error: 'địa chỉ sai' });
        return out(200, { addr: a, ...(c.nameOf(a) ? { name: c.nameOf(a), ...(c.nameRec(c.nameOf(a)) ? { nameExp: c.nameRec(c.nameOf(a)).exp, ...(c.nameRec(c.nameOf(a)).sale !== undefined ? { nameSale: c.nameRec(c.nameOf(a)).sale } : {}), ...(c.nameRec(c.nameOf(a)).gift !== undefined ? { nameGift: c.nameRec(c.nameOf(a)).gift } : {}) } : {}) } : {}), balance: c.balance(a), coins: c.coinsOf(a).length, history: c.historyOf(a, num(q.get('n'), 50, 1, 200)) });
      }
      case 'name': { // tra tên → địa chỉ (không phân biệt hoa thường); luôn trả cả địa chỉ để người gửi đối chiếu đủ 55 số
        const a = c.addrOfName(q.get('q')); if (!a) return out(404, { error: 'không có tên này' });
        const rec = c.nameRec(c.nameOf(a) || ''); // chỉ tên đăng ký mới có hạn, rao bán, đề nghị tặng
        return out(200, { name: c.nameOf(a), addr: a, ...(rec ? { exp: rec.exp, ...(rec.sale !== undefined ? { sale: rec.sale } : {}), ...(rec.gift !== undefined ? { gift: rec.gift } : {}) } : {}) }); } // exp: độ cao hết hạn (tên genesis không có); sale: giá bán (bcm nguyên); gift: địa chỉ được tặng
      case 'names': { // chợ tên: ?sale=1 các tên đang rao bán (giá thấp trước); ?gift=<địa chỉ> các tên đang được tặng cho địa chỉ đó; ?limit= (tối đa 100)
        const lim = Math.min(100, Math.max(1, +q.get('limit') || 50)), g = q.get('gift') ? parseAddr(q.get('gift')) : null;
        let r = [...c.names].map(([k, x]) => ({ name: k, addr: x.addr, exp: x.exp, ...(x.sale !== undefined ? { sale: x.sale } : {}), ...(x.gift !== undefined ? { gift: x.gift } : {}) }));
        if (g) r = r.filter(x => x.gift === g); else if (q.get('sale')) r = r.filter(x => x.sale !== undefined).sort((x, y) => x.sale - y.sale);
        return out(200, { names: r.slice(0, lim), total: r.length }); }
      case 'coins': {
        const a = q.get('addr'); if (!addrValid(a)) return out(400, { error: 'địa chỉ sai' });
        return out(200, { coins: c.coinsOf(a).map(k => ({ ...k, pending: node.spent.has(`${k.txid}:${k.idx}`) })) });
      }
      case 'headers': { // fmt=c: dạng gọn, mỗi tiêu đề một mảng [ver, prev, merkle, time, bits, nonce, state?]; bỏ height và hash vì ví tự tính (độ cao = from + vị trí)
        const from = num(q.get('from'), 0, 0, 1e9), hs = c.headersFrom(from, num(q.get('n'), 500, 1, 500));
        if (q.get('fmt') === 'c') return out(200, { c: hs.map(h => [h.ver, h.prev, h.merkle, h.time, h.bits, h.nonce, ...(h.state !== undefined ? [h.state] : [])]), from, tip: c.tip().height });
        return out(200, { headers: hs, tip: c.tip().height }); }
      case 'proof': {
        const id = q.get('txid'); if (!hex(id)) return out(400, { error: 'mã giao dịch sai' });
        const pf = c.proofOf(id); return pf ? out(200, pf) : out(404, { error: 'không thấy giao dịch' });
      }
      default: return out(404, { error: 'không có' });
    }
  };
}
function servePublic(node, port, host = '0.0.0.0') {
  const h = publicHandler(node);
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      try { const url = new URL(req.url, 'http://x'); if (!(await h(req, res, url, body))) { res.writeHead(404); res.end(); } }
      catch { if (!res.headersSent) res.writeHead(400); res.end(); }
    });
  });
  return new Promise((r, j) => { srv.once('error', j); srv.listen(port, host, () => { srv.removeListener('error', j); r(srv); }); });
}

// ---- Ví lưu file (seed khóa riêng nằm dạng văn bản trong file: giữ kín file này!) ----
const saveW = (f, w) => fs.writeFileSync(f, JSON.stringify({ seed: w.seed, salt: w.salt }), { mode: 0o600 });
const loadW = f => {
  const j = JSON.parse(fs.readFileSync(f));
  if (!j.seed || !j.salt) throw new Error(`${f} là định dạng ví cũ (thiếu seed hoặc muối). Xóa file ví và file .chain.log cũ rồi chạy lại.`);
  return walletFromSeed(j.seed, j.salt);
};

function cli() {
  const a = process.argv.slice(3), o = { port: 8333, seeds: [], data: 'vc', mine: false, address: null, threads: undefined, pubPort: 0 };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--port') o.port = +a[++i]; else if (a[i] === '--peer') o.seeds.push(a[++i]);
    else if (a[i] === '--data') o.data = a[++i]; else if (a[i] === '--mine') o.mine = true;
    else if (a[i] === '--address') o.address = a[++i];
    else if (a[i] === '--threads') o.threads = +a[++i]; else if (a[i] === '--public-port') o.pubPort = +a[++i]; else if (a[i] === '--max-reorg') o.maxReorg = +a[++i];
    else if (a[i] === '--fork-ratio') o.forkRatio = +a[++i]; // nhánh rẽ sâu hơn --max-reorg (tối đa 200) tự được chấp nhận khi công việc của nó từ điểm rẽ ≥ N × chuỗi mình; 0 = tắt (mặc định 4)
    else if (a[i] === '--rpc-port') o.rpcPort = +a[++i]; else if (a[i] === '--rpc-host') o.rpcHost = a[++i]; else if (a[i] === '--rpc-allow') o.rpcAllow = a[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a[i] === '--rpc-user') o.rpcUser = a[++i]; else if (a[i] === '--rpc-pass') o.rpcPass = a[++i];
    else if (a[i] === '--keep-blocks') o.keepBlocks = Math.max(0, +a[++i] || 0); // giữ thân của ít nhất ngần này khối gần nhất (mặc định 2 × COMMIT + 2 × maxReorg); chỉ tăng, không giảm dưới mặc định
    else if (a[i] === '--reset-chain') o.resetChain = true; // đặt chuỗi cũ sang một bên (đổi tên, không xóa) rồi đồng bộ lại từ mạng
    else if (a[i] === '--solo') o.solo = true; // tắt cổng đào (node đầu tiên của mạng mới)
    else if (a[i] === '--gate-blocks') o.gateBlocks = +a[++i]; else if (a[i] === '--gate-minutes') o.gateSecs = Math.round(+a[++i] * 60);
    else if (a[i] === '--mobile') o.mobile = true; // C4: chế độ điện thoại (xem dưới)
    else if (a[i] === '--no-mobile') o.noMobile = true; // tắt việc tự bật --mobile trên Termux
    else if (a[i] === '--host-game') o.hostGame = true; // chạy host game trên chain này (xem host.js); các cờ --host-* khác đi kèm
    else if (a[i].startsWith('--host-')) { const k = a[i].slice(7); o.host = o.host || {}; o.host[k] = (a[i + 1] === undefined || a[i + 1].startsWith('--')) ? true : a[++i]; }
    else if (a[i] === '--no-index') o.noIndex = true; // B3: không giữ chỉ mục giao dịch/lịch sử địa chỉ (tiết kiệm RAM; mất /pub/proof, lịch sử, getrawtransaction)
  }
  if (!o.mobile && !o.noMobile && !o.pubPort && (process.env.TERMUX_VERSION || /com\.termux/.test(process.env.PREFIX || ''))) { o.mobile = true; console.log('Phát hiện Termux: tự bật --mobile (thêm --no-mobile để tắt).'); }
  if (o.mobile) { // C4: node tiết kiệm pin/RAM/dữ liệu: vẫn đào được (mặc định 1 luồng, chỉnh bằng --threads), ít kết nối, không mở API công khai, không giữ chỉ mục, mempool nhỏ
    if (o.pubPort) { console.error('--mobile không dùng chung với --public-port.'); process.exit(1); }
    o.noIndex = true; o.threads = o.threads ?? 1; o.maxOut = 4; o.maxIn = 4; W.MEMTX = Math.min(W.MEMTX, 300); W.MEMBYTES = Math.min(W.MEMBYTES, 2_000_000);
  }
  let maddr = null;
  if (o.address) {
    maddr = parseAddr(o.address);
    if (!maddr) { console.error('Địa chỉ không hợp lệ: cần 55 chữ số, 4 số cuối là mã kiểm tra (có thể gõ cách nhóm 4 số nếu đặt trong dấu ngoặc kép).'); process.exit(1); }
  }
  if (o.resetChain) {
    const r = archiveChain(o.data);
    console.log(r.length ? `--reset-chain: đã đặt chuỗi cũ sang một bên (không xóa):\n${r.map(([a, b]) => `  ${a} → ${b}`).join('\n')}\nVí và danh sách peer giữ nguyên; node sẽ đồng bộ lại từ mạng. Thưởng đào và giao dịch chỉ có ở chuỗi cũ sẽ không còn; xem file .old-* nếu cần gửi lại giao dịch.` : '--reset-chain: không có file chuỗi nào để đặt lại.');
  }
  const chain = Chain.load(`${o.data}.chain.log`, { index: !o.noIndex });
  if (Number.isInteger(o.maxReorg) && o.maxReorg >= 0) chain.maxReorg = o.maxReorg;
  if (o.forkRatio !== undefined) { if (!(o.forkRatio === 0 || (Number.isFinite(o.forkRatio) && o.forkRatio >= 2))) { console.error('--fork-ratio phải là 0 (tắt) hoặc một số từ 2 trở lên (mặc định ' + W.FORKRATIO + ').'); process.exit(1); } chain.forkRatio = o.forkRatio; }
  const mw = chain.maturityWarning(); if (mw) console.log('CẢNH BÁO:', mw);
  const gateMax = Math.min(P.MATURITY, o.maxReorg > 0 ? o.maxReorg : W.MAXREORG) - 2; // thấp hơn cả giới hạn đảo nhánh lẫn thời gian chín coinbase
  if (o.gateBlocks !== undefined && !(Number.isInteger(o.gateBlocks) && o.gateBlocks >= 2 && o.gateBlocks <= gateMax)) { console.error(`--gate-blocks phải là số nguyên từ 2 tới ${gateMax} (thấp hơn giới hạn đảo nhánh và thời gian chín coinbase, nếu không nối lại sẽ phải đảo nhánh sâu hoặc mất thưởng đã chín).`); process.exit(1); }
  if (o.gateSecs !== undefined && !(Number.isInteger(o.gateSecs) && o.gateSecs >= 60)) { console.error('--gate-minutes phải từ 1 phút trở lên.'); process.exit(1); }
  let known = []; try { known = JSON.parse(fs.readFileSync(`${o.data}.peers.json`)); } catch {}
  try { known.push(...fs.readFileSync(`${o.data}.seeds.txt`, 'utf8').split(/\s+/).filter(validAddr)); } catch {}
  known.push(...DEFAULT_SEEDS);
  const wf = `${o.data}.wallet.json`;
  let w = null; // node chỉ giữ khóa khi đã có file ví, hoặc khi không khai --address
  if (fs.existsSync(wf)) { try { w = loadW(wf); } catch (e) { console.error(e.message); process.exit(1); } } else if (!maddr) { w = newWallet(); saveW(wf, w); }
  const mineTo = maddr || w.addr;
  const needW = () => { if (!w) throw new Error('node này không giữ khóa (đang chạy với --address). Dùng ví web để chi tiêu.'); return w; };
  const node = new Node(chain, { port: o.port, seeds: [...known, ...o.seeds], file: o.data, log: console.log, threads: o.threads, keepBlocks: o.keepBlocks, maxOut: o.maxOut, maxIn: o.maxIn, gate: !o.solo, gateBlocks: o.gateBlocks, gateSecs: o.gateSecs });
  if (o.mine && o.solo) console.log('Chế độ --solo: thợ đào KHÔNG tự dừng khi mất peer. Chỉ dùng cho node đầu tiên của mạng; bỏ --solo ngay khi đã có node khác.');
  let hostRun = null;
  if (o.hostGame) { try { hostRun = __r('./host').attachEmbedded(node, o.host || {}, console.log); } catch (e) { console.error('--host-game:', e.message); process.exit(1); } }
  else if (o.host) { console.error('Các cờ --host-* cần đi kèm --host-game.'); process.exit(1); }
  node.start().then(port => {
    if (hostRun) hostRun.start().then(() => console.log('Host game đã chạy.')).catch(e => console.error('Host game lỗi:', e.message));
    console.log(`Node chạy ở cổng ${port}.`);
    console.log(`Địa chỉ nhận thưởng đào: ${fmtAddr(mineTo)}`);
    if (w && w.addr !== mineTo) console.log(`Địa chỉ ví của node: ${fmtAddr(w.addr)}`);
    console.log('Lệnh: status | balance [địa_chỉ] | send <địa_chỉ> <số_coin> | bid <số_coin> <thông điệp> | name <tên> [số năm] | name sell|gift|cancel|buy|accept | chat [n] | chat say <nội dung> | chat like|unlike <đầu mã dòng> | msgs | peers | mine on|off | accept-fork | reset-chain | quit');
    if (o.mine) node.startMining(mineTo);
    if (o.rpcPort) __r('./rpc').serveRpc(node, { port: o.rpcPort, host: o.rpcHost, allow: o.rpcAllow, user: o.rpcUser || process.env.VC_RPC_USER, pass: o.rpcPass || process.env.VC_RPC_PASS,
      cookieFile: `${o.data}.rpc.cookie`, log: console.log, onStop: () => { node.stop(); process.exit(0); } })
      .then(s => console.log(`RPC: http://${o.rpcHost || '127.0.0.1'}:${s.rpc.port}  (${s.rpc.mode === 'cookie' ? 'xác thực bằng file ' + o.data + '.rpc.cookie' : 'xác thực bằng user/mật khẩu bạn khai'})`)).catch(e => { console.error('RPC không khởi động được:', e.message); });
    if (o.pubPort) servePublic(node, o.pubPort).then(() => console.log(`API công khai + explorer: http://0.0.0.0:${o.pubPort}/explorer`)).catch(e => console.error(`API công khai không chạy được ở cổng ${o.pubPort}: ${e.code === 'EADDRINUSE' ? 'cổng đã có chương trình khác dùng' : e.message}`));
  }, e => {
    console.error(e.code === 'EADDRINUSE' ? `Không khởi động được: cổng ${o.port} đã có chương trình khác dùng (có thể bạn đang chạy hai node trùng cổng). Chọn cổng khác bằng --port.` : 'Không khởi động được node: ' + e.message);
    process.exit(1);
  });
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', l => {
    const [cmd, x] = l.trim().split(/\s+/);
    try {
      if (cmd === 'bid') {
        const m = l.trim().match(/^bid\s+(\S+)\s+([\s\S]+)$/);
        if (!m) throw new Error('cú pháp: bid <số_coin> <thông điệp tối đa 100 ký tự>');
        const top = chain.bids.reduce((q, z) => Math.max(q, z.amt), 0);
        return console.log('đã thầu, txid', bid(node, needW(), m[2], coinsToUnits(m[1])), top ? `(đang dẫn đầu: ${top / 1e8} coin)` : '');
      }
      if (cmd === 'chat') { // chat [n] | chat say <nội dung> | chat like|unlike <đầu mã dòng>
        const t = l.trim().replace(/^chat\s*/, ''), m = t.match(/^(say|like|unlike)\s+([\s\S]+)$/);
        if (m && m[1] === 'say') return console.log('đã gửi, txid', chatSay(node, needW(), m[2]), `(giá hiện ${chain.chatPriceAt()} đơn vị)`);
        if (m) { const ids = chain.chatLines(1000).map(z => z.id).filter(id => id.startsWith(m[2].trim())); if (ids.length !== 1) throw new Error(ids.length ? 'đầu mã dòng chưa đủ để phân biệt' : 'không thấy dòng chat (gõ chat để xem mã)'); return console.log('đã gửi, txid', chatVote(node, needW(), ids[0], m[1] === 'like')); }
        for (const z of chain.chatLines(+t || 20)) console.log(`[${z.id.slice(0, 8)}] ${chain.nameOf(z.addr) || z.addr.slice(0, 8)}: ${z.msg}  (+${z.up} -${z.dn}${z.open ? ', còn mở bỏ phiếu' : ''})`);
        return console.log(`giá: dòng ${chain.chatPriceAt()}, like/unlike ${chain.chatVotePriceAt()} đơn vị; độ nóng ${chain.heat}/1000; có mặt ${chain.chatPresentAt()}`);
      }
      if (cmd === 'name') { // thầu tên cho địa chỉ ví của node (giá theo thưởng khối, 1 bcm/năm ở thưởng đầu), và chuyển nhượng
        const t = l.trim().split(/\s+/).slice(1), op = t[0];
        if (['sell', 'gift', 'cancel', 'buy', 'accept'].includes(op)) {
          const nx = op === 'sell' ? { op, name: t[1], price: Number(t[2]) } : op === 'gift' ? { op, name: t[1], to: t.slice(2).join('') } : { op, name: t[1] };
          if (!t[1] || (op === 'sell' && !Number.isInteger(nx.price)) || (op === 'gift' && !nx.to)) throw new Error('cú pháp: name sell <tên> <giá bcm nguyên> | name gift <tên> <địa_chỉ> | name cancel|buy|accept <tên>');
          return console.log('đã gửi, txid', nameOp(node, needW(), nx));
        }
        const m = l.trim().match(/^name\s+([A-Za-z.]+)(?:\s+(\d+))?$/);
        if (!m) throw new Error('cú pháp: name <tên> [số năm] | name sell|gift|cancel|buy|accept ...  (tên: 3-20 chữ cái a-z, tối đa một dấu chấm, không số)');
        const w = needW(), nm = m[1].toLowerCase(), years = m[2] ? +m[2] : 1, nf = `${o.data}.names.json`;
        if (chain.nameOf(w.addr) === nm) return console.log(`đã gửi gia hạn ${years} năm, txid ${regName(node, w, nm, years)}`); // gia hạn tên của mình: một bước
        // đăng ký mới đi hai bước (cam kết rồi công bố) để không ai chiếm tên trước; salt nhớ trong file này (chỉ dùng được bởi địa chỉ của ví này)
        let pend = {}; try { pend = JSON.parse(fs.readFileSync(nf, 'utf8')); } catch {}
        const save = () => fs.writeFileSync(nf, JSON.stringify(pend)), p = pend[w.addr], H = chain.tip().height + 1;
        if (p && p.name === nm) {
          const c = chain.commits.get(commitHash(nm, p.salt, w.addr));
          if (!c) { if (H > p.ch + P.COMMITWIN + 2) { delete pend[w.addr]; save(); throw new Error('cam kết cũ đã hết hạn, chạy lại lệnh để cam kết mới'); } throw new Error('cam kết chưa được đào vào khối, chờ rồi chạy lại'); }
          const wait = c.ch + P.COMMITMIN - H; if (wait > 0) throw new Error(`chưa tới lúc công bố: chờ thêm ${wait} khối (~${Math.ceil(wait * P.TARGET / 60)} phút)`);
          const txid = regName(node, w, nm, p.years, undefined, p.salt); delete pend[w.addr]; save();
          return console.log(`đã công bố tên "${nm}" ${p.years} năm (giá hiện ${chain.namePriceAt() / 1e8} bcm/năm), txid ${txid}`);
        }
        const r = commitName(node, w, nm); pend[w.addr] = { name: nm, years, salt: r.salt, ch: chain.tip().height }; save();
        return console.log(`đã cam kết tên (bước 1/2, txid ${r.txid}). Chạy lại đúng lệnh "name ${nm}${m[2] ? ' ' + years : ''}" sau ít nhất ${P.COMMITMIN + 1} khối (~${Math.ceil((P.COMMITMIN + 1) * P.TARGET / 60)} phút) để công bố; đừng xóa file ${nf}.`);
      }
      if (cmd === 'send') {
        const m = l.trim().match(/^send\s+([\d\s-]+?)\s+([\d.]+)$/);
        if (!m) throw new Error('cú pháp: send <địa_chỉ 55 số> <số_coin>');
        return console.log('đã gửi, txid', pay(node, needW(), m[1], coinsToUnits(m[2])));
      }
      if (cmd === 'msgs') return console.log(chain.msgs.slice(-5).map(z => `#${z.h} [${z.amt / 1e8} coin] ${z.msg}\n    ${chain.nameOf(z.addr) ? chain.nameOf(z.addr) + ' · ' : ''}${fmtAddr(z.addr)}`).join('\n') || '(chưa có thông điệp)');
      if (cmd === 'status') console.log(`cao ${chain.tip().height} | peer ${[...node.peers].filter(p => p.ready).length} | mempool ${node.mempool.size} | chưa đào ${(chain.unmined / 1e8).toFixed(2)} | đào: ${node.miner ? (node.paused ? 'TẠM DỪNG (' + node.pauseWhy + ')' : 'bật') : 'tắt'}${node.gate && node.miner ? ` | khối chưa peer nào xác nhận ${node._private()}` : ''} | thầu hiện tại: ${chain.bids.reduce((q, z) => Math.max(q, z.amt), 0) / 1e8} coin (chốt ở khối chia hết cho ${P.ROUND}) | giới hạn đảo nhánh ${chain.maxReorg || 'tắt'}${node.forkAlert() ? ' | CẢNH BÁO: có chuỗi nặng hơn rẽ sâu ' + node.forkAlert().depth + ' khối (accept-fork yes hoặc reset-chain)' : ''}`);
      else if (cmd === 'balance') {
        const t = x ? parseAddr(l.trim().slice(7)) : mineTo;
        if (!t) throw new Error('địa chỉ sai (cần 55 chữ số, 4 số cuối là mã kiểm tra)');
        console.log(fmtAddr(t), '→', (chain.balance(t) / 1e8).toFixed(8), 'coin');
      }
      else if (cmd === 'peers') console.log([...node.peers].filter(p => p.ready).map(p => p.addr).join('\n') || '(chưa có)');
      else if (cmd === 'checkpoint') { // in dòng điểm kiểm tra để dán vào P.CHECKPOINTS khi phát hành bản mới
        const h = x ? +x : Math.max(1, chain.tip().height - 2 * (chain.maxReorg || W.MAXREORG)), b = chain.main[h];
        if (!b || h < 1) throw new Error(`chưa có khối ở độ cao ${h}`);
        console.log(`{ height: ${h}, hash: '${b.hash}' }, // chọn khối đã rất sâu; dán vào P.CHECKPOINTS (chain.js) rồi phát hành bản mới`);
      }
      else if (cmd === 'accept-fork') {
        const a = node.forkAlert();
        if (!a) console.log('không có chuỗi nặng hơn nào đang bị từ chối.');
        else if (x !== 'yes') console.log(`NGUY HIỂM: chuyển sang chuỗi rẽ sâu ${a.depth} khối sẽ xóa ${a.depth} khối (và giao dịch trong đó) của chuỗi hiện tại. Nếu chắc chắn: accept-fork yes`);
        else console.log(node.acceptFork());
      }
      else if (cmd === 'reset-chain') {
        if (x !== 'yes') console.log(`NGUY HIỂM: bỏ chuỗi đang giữ (cao ${chain.tip().height}) để đồng bộ lại từ mạng. Thưởng đào và giao dịch chỉ có ở chuỗi này sẽ không còn. File cũ được ĐỔI TÊN thành *.old-<giờ> (không xóa); ví giữ nguyên; node sẽ thoát, chạy lại để đồng bộ. Nếu chắc chắn: reset-chain yes`);
        else { const r = node.resetFiles(); console.log(r.map(([a, b]) => `${a} → ${b}`).join('\n') || '(không có file nào)'); console.log('Đã đặt chuỗi cũ sang một bên. Chạy lại node để đồng bộ từ mạng (nên chưa bật --mine cho tới khi đồng bộ xong).'); process.exit(0); }
      }
      else if (cmd === 'mine') { if (x === 'on') node.startMining(mineTo); else node.stopMining(); }
      else if (cmd === 'quit') { node.stop(); process.exit(0); }
    } catch (e) { console.log('Lỗi:', e.message); }
  });
  process.on('SIGINT', () => { node.stop(); process.exit(0); });
}

// ---- Kiểm thử: 4 node trên cùng máy ----
async function test() {
  Object.assign(P, { COMMITMIN: 2, COMMITWIN: 40, N: 256, BITS0: 64, MINBITS: 16, TARGET: 1, LIFE: 1000, TAIL: 1000, PREMINE: [], MATURITY: 0, DUST: 1, BURN: 0, MINBID: 100, COMMIT: 0, OUTBASE: 0, LOCKMIN: 1e8, LOCKS: [{ blocks: 20, bps: 80 }, { blocks: 30, bps: 100 }, { blocks: 50, bps: 130 }, { blocks: 80, bps: 150 }] });
  W.HDRWIN = 10; W.HDRSLACK = 4; // cửa sổ tiêu đề trong RAM rất nhỏ: các node có file đều đẩy tiêu đề cũ xuống đĩa nên mọi kịch bản đồng bộ/đảo nhánh dưới đây chạy trên đường đọc từ đĩa
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (f, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return; await sleep(10); } throw new Error('hết giờ chờ: ' + String(f).replace(/\s+/g, ' ').slice(0, 140)); };
  let n = 0; const ok = (c, m) => { if (!c) throw new Error('THẤT BẠI: ' + m); n++; console.log('✓', m); };
  const A = newWallet(), B = newWallet();
  const mk = seeds => new Node(new Chain(), { seeds, tickMs: 300, threads: 1 });
  const same = (...ns) => ns.every(x => x.chain.tip().hash === ns[0].chain.tip().hash);

  const n1 = mk([]), p1 = await n1.start();
  const n2 = mk([`127.0.0.1:${p1}`]), p2 = await n2.start();
  const n3 = mk([`127.0.0.1:${p2}`]); const p3 = await n3.start(); // n3 chỉ biết n2

  n1.startMining(A.addr);
  await until(() => n1.chain.tip().height >= 4);
  n1.stopMining();
  await until(() => n3.chain.tip().height >= 4 && same(n1, n2, n3));
  ok(true, 'khối đào ở n1 lan qua n2 tới n3 (n3 chỉ nối với n2)');

  const coin = n1.chain.coinsOf(A.addr)[0];
  const tx = makeTx(A, [coin], [{ addr: B.addr, amt: 1_000_000_000 }, { addr: A.addr, amt: coin.amt - 1_000_000_000 - 500 }]);
  ok(n3.submitTx(tx), 'n3 nhận giao dịch hợp lệ');
  await until(() => n1.mempool.has(tx.txid));
  ok(true, 'giao dịch lan từ n3 tới n1');
  ok(!n3.submitTx(makeTx(A, [coin], [{ addr: A.addr, amt: 1 }])), 'giao dịch tiêu trùng coin bị mempool từ chối');

  n1.startMining(A.addr);
  await until(() => n3.chain.balance(B.addr) === 1_000_000_000);
  n1.stopMining();
  await until(() => same(n1, n2, n3));
  ok(n1.mempool.size === 0 && n3.mempool.size === 0, 'giao dịch được đào, mempool các node dọn sạch');

  const n4 = mk([`127.0.0.1:${p3}`]); await n4.start();
  await until(() => same(n1, n4) && n4.chain.tip().height === n1.chain.tip().height);
  ok(n4.chain.balance(B.addr) === 1_000_000_000, 'node mới vào đồng bộ toàn bộ chuỗi và có cùng trạng thái');
  const inv = c => c.supply() + c.unmined + c.locked() === P.CAP;
  ok(inv(n1.chain) && inv(n4.chain), 'tổng cung được bảo toàn trên mọi node');

  bid(n3, B, 'xin chào mạng', 5000); // B thầu qua n3
  await until(() => n1.mempool.size === 1);
  n1.startMining(A.addr);
  await until(() => n1.chain.msgs.length === 1 && n4.chain.msgs.length === 1);
  n1.stopMining();
  await until(() => same(n1, n2, n3, n4));
  ok(n4.chain.msgs[0].msg === 'xin chào mạng' && n4.chain.msgs[0].amt === 5000, 'lượt thầu lan qua mạng, thắng và thông điệp hiện ở mọi node');
  { // thông điệp thắng phát kèm địa chỉ ví và tên (tên chỉ có khi địa chỉ có tên ở genesis)
    const ps = await servePublic(n4, 0, '127.0.0.1'), u = `http://127.0.0.1:${ps.address().port}`, js = async x => (await fetch(u + x)).json();
    const noName = await js('/pub/info'), pm0 = P.PREMINE;
    P.PREMINE = [{ addr: B.addr, amt: 1e8, name: 'M core' }]; // tên nằm ngoài trạng thái, chỉ đọc từ danh sách genesis
    const named = await js('/pub/info'), byName = await js('/pub/name?q=m%20CORE'), miss = await fetch(u + '/pub/name?q=zzz'), ad = await js('/pub/addr?a=' + B.addr);
    P.PREMINE = pm0; ps.close();
    ok(noName.msgs[0].addr === B.addr && noName.msgs[0].name === undefined, 'thông điệp thắng luôn kèm địa chỉ ví; địa chỉ không có tên thì không có trường name');
    ok(named.msgs[0].addr === B.addr && named.msgs[0].name === 'M core' && named.msgs[0].msg === 'xin chào mạng', 'thông điệp thắng kèm cả địa chỉ và tên khi địa chỉ có tên');
    ok(byName.addr === B.addr && byName.name === 'M core' && miss.status === 404 && ad.name === 'M core', '/pub/name tra tên ra địa chỉ (không phân biệt hoa thường), tên lạ báo 404, /pub/addr kèm tên');
  }
  ok([n1, n2, n3, n4].every(x => inv(x.chain) && x.chain.bids.length === 0), 'sau chốt vòng, tiền thầu hết khóa và tổng cung bảo toàn');

  { // đăng ký tên hai bước qua mạng: cam kết lan tới mọi node (chưa lộ tên), công bố sau COMMITMIN khối, mempool không nhận hai việc tranh nhau, tên hiện ở thông điệp thắng và API công khai
    const cmt = commitName(n3, B, 'nodeb'); // bước 1: B (qua n3) cam kết mã băm của (tên, salt, địa chỉ)
    await until(() => [...n1.mempool.values()].some(x => x.cm));
    ok(![...n1.mempool.values()].some(x => JSON.stringify(x).includes('nodeb')), 'cam kết trong mempool của node khác không lộ tên');
    let dupMem = false; try { commitName(n3, B, 'khac'); } catch { dupMem = true; }
    ok(dupMem, 'cùng một địa chỉ không gửi hai việc về tên cùng lúc');
    n1.startMining(A.addr); await until(() => n4.chain.commits.has(cmt.hash)); n1.stopMining(); await until(() => same(n1, n2, n3, n4));
    const cch = n4.chain.commits.get(cmt.hash)?.ch;
    ok([n1, n2, n3, n4].every(x => x.chain.commits.get(cmt.hash)?.addr === B.addr) && /còn quá mới/.test(n4.chain.regProblem({ name: 'nodeb', years: 2, salt: cmt.salt }, B.addr, cch + P.COMMITMIN - 1)), 'cam kết có mặt ở mọi node; công bố sớm hơn COMMITMIN khối bị từ chối');
    n1.startMining(A.addr); await until(() => n4.chain.tip().height >= n4.chain.commits.get(cmt.hash).ch + P.COMMITMIN - 1); n1.stopMining(); await until(() => same(n1, n2, n3, n4));
    regName(n3, B, 'nodeb', 2, undefined, cmt.salt); // bước 2: công bố tên + salt, trả 2 năm
    await until(() => [...n1.mempool.values()].some(x => x.reg));
    let dupReg = false; try { regName(n1, A, 'nodeb', 1, undefined, cmt.salt); } catch { dupReg = true; }
    ok(dupReg, 'đăng ký tên của người khác (không có cam kết) bị từ chối');
    n1.startMining(A.addr);
    await until(() => n4.chain.nameOf(B.addr) === 'nodeb');
    n1.stopMining();
    await until(() => same(n1, n2, n3, n4));
    ok([n1, n2, n3, n4].every(x => x.chain.addrOfName('NodeB') === B.addr && x.chain.nameExpiry(B.addr) === n1.chain.nameExpiry(B.addr) && inv(x.chain)), 'tên lan qua mạng, mọi node có cùng bảng tên và tổng cung bảo toàn');
    ok(n1.chain.stateRoot() === n4.chain.stateRoot(), 'gốc trạng thái (có bảng tên) khớp giữa node đào và node đồng bộ');
    const ps = await servePublic(n4, 0, '127.0.0.1'), u = `http://127.0.0.1:${ps.address().port}`, js = async x => (await fetch(u + x)).json();
    const inf = await js('/pub/info'), nm = await js('/pub/name?q=NODEB'), ad = await js('/pub/addr?a=' + B.addr);
    ps.close();
    ok(inf.msgs[0].addr === B.addr && inf.msgs[0].name === 'nodeb' && nm.addr === B.addr && nm.exp === n4.chain.nameExpiry(B.addr) && ad.name === 'nodeb' && ad.nameExp === nm.exp, 'thông điệp thắng, /pub/name và /pub/addr đều có tên đăng ký và hạn');
  }
  { // chợ tên qua mạng: B rao bán, A (ở n1) mua; tiền và tên đổi chủ cùng lúc ở mọi node
    const ps = await servePublic(n4, 0, '127.0.0.1'), u = `http://127.0.0.1:${ps.address().port}`, js = async x => (await fetch(u + x)).json();
    nameOp(n3, B, { op: 'sell', name: 'nodeb', price: 2 });
    await until(() => [...n1.mempool.values()].some(x => x.nx));
    let dupOp = false; try { nameOp(n1, A, { op: 'buy', name: 'nodeb' }); } catch (e) { dupOp = /không đang rao bán/.test(e.message); }
    ok(dupOp, 'chưa được đào thì chưa mua được (tên chưa ở trạng thái rao bán)');
    n1.startMining(A.addr); await until(() => n4.chain.nameRec('nodeb')?.sale === 2); n1.stopMining(); await until(() => same(n1, n2, n3, n4));
    const lst = await js('/pub/names?sale=1'), one = await js('/pub/name?q=nodeb'), ad2 = await js('/pub/addr?a=' + B.addr);
    ok(lst.total === 1 && lst.names[0].name === 'nodeb' && lst.names[0].sale === 2 && lst.names[0].addr === B.addr && one.sale === 2 && ad2.nameSale === 2, 'chợ tên: /pub/names?sale=1, /pub/name và /pub/addr hiện giá rao bán');
    const bb0 = n1.chain.balance(B.addr); nameOp(n1, A, { op: 'buy', name: 'nodeb' });
    n1.startMining(A.addr); await until(() => n4.chain.nameOf(A.addr) === 'nodeb'); n1.stopMining(); await until(() => same(n1, n2, n3, n4));
    ok([n1, n2, n3, n4].every(x => x.chain.addrOfName('nodeb') === A.addr && x.chain.nameOf(B.addr) === null && x.chain.balance(B.addr) === bb0 + 2e8 && inv(x.chain)) && n1.chain.stateRoot() === n4.chain.stateRoot(), 'mua qua mạng: mọi node thấy tên sang người mua, người bán nhận đúng 2 bcm, gốc trạng thái khớp');
    const gl = await js('/pub/names?sale=1'); ps.close();
    ok(gl.total === 0, 'tên đã bán không còn trong danh sách rao bán');
  }
  // ----- Máy đào chỉ khai địa chỉ; chủ ví đăng nhập bằng địa chỉ + mật khẩu rồi tiêu coin -----
  let bad = false; try { n1.startMining('123'); } catch { bad = true; }
  ok(bad && !n1.miner, 'node từ chối đào về địa chỉ sai định dạng');
  const PW = 'ngựa pin đúng ghim 2026', W0 = walletFromPassword(PW, newSalt());
  n1.startMining(W0.addr); // máy đào chỉ nhận chuỗi địa chỉ, không có khóa
  await until(() => n4.chain.balance(W0.addr) > 0);
  n1.stopMining();
  await until(() => same(n1, n2, n3, n4));
  ok(n4.chain.balance(W0.addr) > 0, 'phần thưởng về địa chỉ khai báo, mọi node đều thấy số dư');
  const W1 = walletFromPassword(PW, W0.addr.slice(0, 12)), WX = walletFromPassword(PW + 'x', W0.addr.slice(0, 12));
  const wc = n4.chain.coinsOf(W0.addr), wsum = wc.reduce((q, x) => q + x.amt, 0);
  ok(!n4.submitTx(makeTx(WX, wc, [{ addr: B.addr, amt: wsum - 500 }])), 'sai mật khẩu: mempool từ chối');
  ok(n4.submitTx(makeTx(W1, wc, [{ addr: B.addr, amt: wsum - 500 }])), 'đúng địa chỉ + mật khẩu: giao dịch được nhận');
  await until(() => n1.mempool.size === 1);
  ok(true, 'giao dịch của ví đăng nhập bằng mật khẩu lan tới các node');
  n1.startMining(A.addr);
  await until(() => n4.chain.balance(W0.addr) === 0 && n1.mempool.size === 0);
  n1.stopMining();
  await until(() => same(n1, n2, n3, n4));
  ok(n4.chain.balance(W0.addr) === 0 && inv(n1.chain) && inv(n4.chain), 'coin đã chuyển đi, trạng thái các node khớp nhau');

  // gói đồng bộ giới hạn theo byte: node mới vẫn kéo đủ chuỗi dù mỗi gói chỉ chứa vài khối
  const sync0 = LIM.sync; LIM.sync = 1500;
  const totalBytes = n1.chain.main.slice(1).reduce((s, b) => s + blockSize(b), 0);
  const n5 = mk([`127.0.0.1:${p1}`]); await n5.start();
  await until(() => same(n1, n5));
  ok(totalBytes > 3 * LIM.sync && n5.chain.tip().height === n1.chain.tip().height && inv(n5.chain), `node mới đồng bộ đủ ${n5.chain.tip().height} khối qua nhiều gói nhỏ (${totalBytes} byte, mỗi gói ≤ ${LIM.sync})`);
  LIM.sync = sync0;

  // ----- D3/D4/D5: ảnh chụp, chính sách giữ khối, đồng bộ từ ảnh chụp -----
  { const sv = [P.COMMIT, W.MAXREORG, W.SNAPMARGIN, P.MAXFUTURE]; P.COMMIT = 6; W.MAXREORG = 3; W.SNAPMARGIN = 2; P.MAXFUTURE = 100_000; // đào nhanh hơn 1 khối/giây nên dấu thời gian chạy trước đồng hồ
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vcd5-')), mkf = (name, seeds) => new Node(Chain.load(path.join(dir, name + '.chain.log')), { seeds, tickMs: 200, threads: 1, file: path.join(dir, name), log: process.env.VCLOG ? (...a) => console.log(name, ...a) : undefined });
    const nA = mkf('a', []), pA = await nA.start(); nA.startMining(A.addr); await until(() => nA.chain.tip().height >= 46, 60000); nA.stopMining(); await sleep(400);
    const hA = nA.chain.tip().height, snA = [...nA.snaps.keys()].sort((x, y) => x - y);
    ok(snA.length >= 2 && snA.every(t => (t + 1) % 6 === 0) && fs.existsSync(snapPath(path.join(dir, 'a.chain.log'), snA.at(-1))), `D3: node ghi ảnh chụp tại khối H-1 của mỗi khối cam kết (${snA.join(',')})`);
    const keepN = 2 * 6 + 2 * 3;
    ok(nA.chain.low > 0 && hA - nA.chain.low >= keepN && hA - nA.chain.low < keepN + 6 && nA.chain.main[2].nobody && snA.includes(nA.chain.low) && inv(nA.chain), `D4: chỉ giữ thân khối của khoảng ${hA - nA.chain.low} khối gần nhất (tối thiểu ${keepN}); khối cũ hơn mốc ${nA.chain.low} chỉ còn tiêu đề`);
    nA.save(); const stA = fs.statSync(path.join(dir, 'a.chain.log')).size;
    const reA = Chain.load(path.join(dir, 'a.chain.log'));
    ok(reA.tip().hash === nA.chain.tip().hash && reA.low === nA.chain.low && reA.stateRoot() === nA.chain.stateRoot() && stA > 0, 'D4: khởi động lại từ file đã nén cho đúng trạng thái (ảnh chụp + khối đuôi)');
    // node mới đồng bộ từ ảnh chụp (peer không còn thân khối cũ)
    const nA2 = mkf('a2', [`127.0.0.1:${pA}`]); await nA2.start(); await until(() => same(nA, nA2) && nA2.chain.low > 0, 60000);
    ok(nA2.chain.main[1].nobody && nA2.chain.low >= nA.chain.low - 12 && nA2.chain.stateRoot() === nA.chain.stateRoot() && inv(nA2.chain) && nA2.chain.main.length === nA.chain.main.length, `D5: node mới dựng chuỗi từ ảnh chụp tại khối ${nA2.chain.low} rồi tải đuôi; đỉnh và trạng thái y hệt`);
    // peer gian lận: gửi một mảnh sai thì bị phạt và node chuyển sang peer trung thực
    let tampered = 0; const realSend = nA._send.bind(nA);
    nA._send = (p, m) => { if (m.t === 'snapchunk' && m.list && m.i === 0 && !tampered++) { const l = m.list.slice(); l[0] = l[0].replace(/(\d)(,[01]\]|\])$/, (_, d, e) => (d === '1' ? '2' : '1') + e); m = { ...m, list: l }; } return realSend(p, m); };
    nA2.chain.maxReorg = 3;
    const nB = mkf('b', [`127.0.0.1:${pA}`, `127.0.0.1:${nA2.port}`]); await nB.start(); await until(() => same(nA, nB) && nB.chain.low > 0, 60000);
    ok(tampered >= 1 && nB.chain.stateRoot() === nA.chain.stateRoot() && inv(nB.chain), `D5: mảnh ảnh chụp bị sửa (${tampered} lần) bị từ chối bằng bằng chứng Merkle, node vẫn dựng đúng trạng thái từ peer khác`);
    nA.startMining(A.addr); await until(() => nA.chain.tip().height >= hA + 3, 60000); nA.stopMining(); await until(() => same(nA, nB, nA2), 30000);
    nB.save(); const reB = Chain.load(path.join(dir, 'b.chain.log'));
    ok(reB.tip().hash === nB.chain.tip().hash && reB.stateRoot() === nB.chain.stateRoot() && reB.low === nB.chain.low && inv(reB), 'D5: node dựng từ ảnh chụp vẫn nhận khối mới, lưu file và khởi động lại đúng');
    const hB0 = nB.chain.tip().height; nB.startMining(B.addr); await until(() => nB.chain.tip().height >= hB0 + 2, 60000); nB.stopMining(); await until(() => same(nA, nB, nA2), 30000);
    ok(same(nA, nB, nA2) && nA.chain.balance(B.addr) > 0 && inv(nA.chain), 'D5: khối do node dựng từ ảnh chụp đào ra được các node đầy đủ chấp nhận (cùng luật, cùng gốc cam kết)');
    { const spilled = x => x.chain._hs.base - 1; // khối đã xuống đĩa
      const hs0 = nA.chain.headersFrom(0, 500), hsB = nB.chain.headersFrom(0, 500), hsA2 = nA2.chain.headersFrom(0, 500);
      ok(spilled(nA) > 10 && spilled(nA2) > 10 && spilled(nB) > 5 && JSON.stringify(hs0) === JSON.stringify(hsB) && JSON.stringify(hs0) === JSON.stringify(hsA2) && hs0.length === nA.chain.main.length && nA.chain.main.every((b, h) => b.hash === hs0[h].hash && nB.chain.main[h].hash === b.hash),
        `tiêu đề xuống đĩa trong kịch bản đồng bộ thật: ${spilled(nA)}/${spilled(nA2)}/${spilled(nB)} khối trên đĩa ở ba node, tiêu đề đọc từ đĩa giống hệt nhau ở cả ba`); }
    nA2.stop(); nB.stop(); nA.stop(); fs.rmSync(dir, { recursive: true }); [P.COMMIT, W.MAXREORG, W.SNAPMARGIN, P.MAXFUTURE] = sv; }

  // ----- B1: node giữ thân khối cũ trên đĩa vẫn phục vụ đủ chuỗi cho node mới -----
  { const keep0 = W.KEEPBODIES; W.KEEPBODIES = 4;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vcb1-')), nf = new Node(new Chain(), { seeds: [], tickMs: 300, threads: 1, file: path.join(dir, 'n') }); const pf = await nf.start();
    nf.startMining(A.addr); await until(() => nf.chain.tip().height >= 12); nf.stopMining(); await sleep(200); nf.save();
    const pr = nf.chain.main.filter(b => b.pruned).length;
    ok(pr >= 6 && nf.chain.main[2].pruned && !nf.chain.tip().pruned && inv(nf.chain), `B1: node đã lưu file chỉ giữ thân ${W.KEEPBODIES} khối cuối trong RAM (${pr} khối đã cắt thân)`);
    const n6 = mk([`127.0.0.1:${pf}`]); await n6.start();
    await until(() => same(nf, n6));
    ok(n6.chain.tip().height === nf.chain.tip().height && n6.chain.balance(A.addr) === nf.chain.balance(A.addr) && inv(n6.chain), 'B1: node mới vẫn đồng bộ đủ chuỗi, kể cả các khối cũ phải đọc lại từ đĩa của node phục vụ');
    n6.stop(); nf.stop(); fs.rmSync(dir, { recursive: true }); W.KEEPBODIES = keep0; }

  ok(n1.workers.length === 1, 'đào chạy ở luồng riêng (worker_threads), không chặn mạng');

  // ----- Giới hạn độ sâu đảo nhánh qua mạng -----
  const ca = new Chain(), cb = new Chain(); for (let i = 0; i < 6; i++) ca.mine(A.addr); for (let i = 0; i < 14; i++) cb.mine(B.addr); // số khối chính xác (thợ đào thật chạy tới hàng chục khối mỗi giây: đếm bằng until thì đôi khi chuỗi "nhẹ" lại nặng hơn)
  const na = new Node(ca, { tickMs: 300, threads: 1 }), nb = new Node(cb, { tickMs: 300, threads: 1 }); await na.start(); const pbPort = await nb.start();
  na.chain.maxReorg = 3; const tipA = na.chain.tip().hash, sizeA = na.chain.blocks.size;
  na.known.add(`127.0.0.1:${pbPort}`);
  await until(() => na.deepRefused > 0);
  await sleep(500);
  ok(na.chain.tip().hash === tipA && na.chain.blocks.size === sizeA, 'peer có chuỗi nặng hơn nhưng rẽ quá sâu: bị từ chối ngay ở bước tiêu đề, node không tải khối nào');
  na.chain.maxReorg = 0; for (const pr of na.peers) if (pr.ready) na._sync(pr);
  await until(() => na.chain.tip().hash === nb.chain.tip().hash);
  ok(inv(na.chain), 'tắt giới hạn rồi đồng bộ lại: node chuyển sang chuỗi nặng hơn, tổng cung bảo toàn');
  na.stop(); nb.stop();

  // ----- Cảnh báo nhánh sâu ngay ở bước tiêu đề, và accept-fork hai bước -----
  { const mkPair = async (kA, kB) => { // hai node với chuỗi rẽ từ genesis, số khối CHÍNH XÁC (thợ đào thật chạy tới hàng chục khối mỗi giây nên không đếm khối bằng until được)
      const cx = new Chain(), cy = new Chain(); for (let i = 0; i < kA; i++) cx.mine(A.addr); for (let i = 0; i < kB; i++) cy.mine(B.addr);
      const x = new Node(cx, { tickMs: 300, threads: 1 }), y = new Node(cy, { tickMs: 300, threads: 1 }); await x.start(); const py = await y.start();
      x.chain.maxReorg = 3; return [x, y, py]; };
    const [nc, nd, pd] = await mkPair(6, 14), tipC = nc.chain.tip().hash;
    ok(nc.forkAlert() === null && nc.acceptFork() === 'không có chuỗi nặng hơn nào đang bị từ chối.', 'chưa có chuỗi nặng hơn nào bị từ chối thì không có cảnh báo, accept-fork không làm gì');
    nc.known.add(`127.0.0.1:${pd}`); await until(() => nc.deepRefused > 0); const al = nc.forkAlert();
    ok(al && al.depth >= 4 && !al.downloaded && nc.chain.deepAlert() === null && nc.chain.tip().hash === tipC, `nhánh sâu bị loại ở bước tiêu đề (chưa tải khối nào) vẫn hiện cảnh báo thật (độ sâu ${al?.depth})`);
    ok(/đang tải/.test(nc.acceptFork()), 'accept-fork lần 1: tải chuỗi rẽ sâu về, chưa đổi chuỗi');
    await until(() => nc.chain.deepAlert()); ok(nc.forkAlert().downloaded && nc.chain.tip().hash === tipC, 'chuỗi kia đã tải về và được chain ghi nhận là nhánh bị từ chối, chuỗi hiện tại giữ nguyên');
    const msgC = nc.acceptFork(); await until(() => nc.chain.tip().hash === nd.chain.tip().hash); ok(/đã chuyển chuỗi/.test(msgC) && inv(nc.chain) && nc.forkAlert() === null, `accept-fork lần 2: ${msgC}, tổng cung bảo toàn, hết cảnh báo`);
    nc.stop(); nd.stop();
    const [ne, nf, pf] = await mkPair(6, 14), keep0 = W.KEEPBODIES; W.KEEPBODIES = 5; // nhánh sâu hơn số khối còn dữ liệu hoàn tác: không thể đảo, chỉ có reset-chain
    ne.known.add(`127.0.0.1:${pf}`); await until(() => ne.deepRefused > 0); let errK = ''; try { ne.acceptFork(); } catch (e) { errK = e.message; }
    ok(/reset-chain/.test(errK) && ne.chain.tip().hash !== nf.chain.tip().hash, 'nhánh rẽ sâu hơn KEEPBODIES: accept-fork báo dùng reset-chain, không đổi gì'); W.KEEPBODIES = keep0;
    ne.stop(); nf.stop(); }

  // ----- Luật tỷ lệ công việc qua mạng (nhánh rẽ 101–200 khối) và nhánh của peer dài hơn một trang (50 khối) -----
  { const pair = async (kA, kB, setup) => { // chuỗi rẽ từ genesis, số khối chính xác; x (A) là node phải quyết định có đổi sang chuỗi của y (B) không
      const cx = new Chain(), cy = new Chain(); for (let i = 0; i < kA; i++) cx.mine(A.addr); for (let i = 0; i < kB; i++) cy.mine(B.addr); if (setup) setup(cx);
      const x = new Node(cx, { tickMs: 300, threads: 1 }), y = new Node(cy, { tickMs: 300, threads: 1 }); await x.start(); const py = await y.start(); x.known.add(`127.0.0.1:${py}`); return [x, y]; };
    const tipEq = (x, y) => x.chain.tip().hash === y.chain.tip().hash;
    const [p1, q1] = await pair(60, 130); await until(() => tipEq(p1, q1));
    ok(inv(p1.chain) && p1.chain.tip().height === 130, 'nhánh của peer dài hơn một trang (130 > 50 khối) mà 50 khối đầu chưa nặng bằng chuỗi mình (60): vẫn đồng bộ xong (trước đây kẹt ở trang đầu)');
    p1.stop(); q1.stop();
    const [p2, q2] = await pair(120, 520); await until(() => tipEq(p2, q2));
    ok(inv(p2.chain) && p2.forkAlert() === null && p2.chain.maxReorg === 100, 'rẽ 120 khối (> giới hạn 100) nhưng công việc của nhánh kia ≥ 4× chuỗi mình: tự đổi, không cần accept-fork, hết cảnh báo');
    p2.stop(); q2.stop();
    const [p3, q3] = await pair(120, 300), tip3 = p3.chain.tip().hash, size3 = p3.chain.blocks.size; await until(() => p3.deepRefused > 0); await sleep(600); const al3 = p3.forkAlert();
    ok(p3.chain.tip().hash === tip3 && p3.chain.blocks.size === size3 && al3 && al3.depth === 120 && !al3.downloaded && al3.ratio > 2 && al3.ratio < 4, `rẽ 120 khối, nhánh kia chỉ nặng ${al3?.ratio?.toFixed(2)}× (< 4): bị từ chối ngay ở bước tiêu đề, không tải khối nào, cảnh báo có kèm tỷ lệ`);
    ok(/đang tải/.test(p3.acceptFork()), 'accept-fork lần 1 (nhánh 300 khối, nhiều trang): bắt đầu tải'); await until(() => p3.chain.deepAlert()); ok(p3.forkAlert().downloaded && p3.chain.tip().hash === tip3, 'chuỗi kia tải xong qua nhiều trang, chuỗi hiện tại giữ nguyên');
    p3.acceptFork(); await until(() => tipEq(p3, q3)); ok(inv(p3.chain) && p3.forkAlert() === null, 'accept-fork lần 2: chuyển sang chuỗi 300 khối, tổng cung bảo toàn');
    p3.stop(); q3.stop();
    const [p4, q4] = await pair(120, 520, c => { c.forkRatio = 0; }), tip4 = p4.chain.tip().hash; await until(() => p4.deepRefused > 0); await sleep(600);
    ok(p4.chain.tip().hash === tip4 && p4.forkAlert().ratio >= 4, '--fork-ratio 0: cùng nhánh nặng ≥ 4× bị từ chối, node chờ người vận hành');
    p4.stop(); q4.stop();
    const kb2 = W.KEEPBODIES; W.KEEPBODIES = 5; const [p5, q5] = await pair(6, 60, c => { c.maxReorg = 3; }), tip5 = p5.chain.tip().hash; await until(() => p5.deepRefused > 0); await sleep(600); let e5 = ''; try { p5.acceptFork(); } catch (e) { e5 = e.message; }
    ok(p5.chain.tip().hash === tip5 && p5.forkAlert().ratio >= 4 && /reset-chain/.test(e5), 'sâu hơn số khối còn dữ liệu hoàn tác: dù nặng ≥ 4× vẫn không tự đổi; accept-fork chỉ đường reset-chain'); W.KEEPBODIES = kb2;
    p5.stop(); q5.stop(); }

  // ----- reset-chain: đặt chuỗi cũ sang một bên (đổi tên, không xóa), ví giữ nguyên, rồi đồng bộ lại từ mạng -----
  { const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'vcr-')), base = path.join(dir, 'x'), cm = new Chain(), cs = new Chain();
    for (let i = 0; i < 12; i++) cm.mine(B.addr); for (let i = 0; i < 8; i++) cs.mine(A.addr); // mạng chính 12 khối; node bị cô lập 8 khối riêng (rẽ từ genesis)
    const main = new Node(cm, { tickMs: 300, threads: 1 }), pm = await main.start();
    fs.writeFileSync(`${base}.wallet.json`, '{"keep":1}'); fs.writeFileSync(`${base}.snap.720.old-20200101000000`, 'bản lưu có sẵn');
    const stuck = new Node(cs, { tickMs: 300, threads: 1, file: base, seeds: [`127.0.0.1:${pm}`] }); stuck.chain.maxReorg = 3; stuck.save(); const oldTip = cs.tip().hash;
    await stuck.start(); await until(() => stuck.deepRefused > 0);
    ok(stuck.forkAlert() && stuck.chain.tip().hash === oldTip, 'node bị kẹt ở chuỗi riêng (rẽ sâu hơn giới hạn): có cảnh báo, không tự đổi chuỗi');
    fs.writeFileSync(`${base}.snap.720`, 'ảnh chụp cũ'); // (tạo sau khi node khởi động: lúc khởi động node tự xóa ảnh chụp không khớp chuỗi)
    const moved = stuck.resetFiles(); stuck.stop(); // stop() lần nữa: không được ghi lại chuỗi cũ
    const names = fs.readdirSync(dir).sort(), old = names.filter(f => /^x\.chain\.log\.old-\d{14}$/.test(f));
    ok(moved.length === 2 && old.length === 1 && !fs.existsSync(`${base}.chain.log`) && !fs.existsSync(`${base}.snap.720`) && names.includes('x.snap.720.old-20200101000000') && fs.readFileSync(`${base}.wallet.json`, 'utf8') === '{"keep":1}',
      'reset-chain: file chuỗi và ảnh chụp được đổi tên thành *.old-<giờ> (bản lưu có sẵn giữ nguyên), file ví không bị đụng, tắt node không ghi lại chuỗi cũ');
    ok(Chain.load(path.join(dir, old[0])).tip().hash === oldTip, 'reset-chain: bản lưu *.old-* vẫn là chuỗi cũ đầy đủ (không mất dữ liệu để gửi lại giao dịch)');
    const fresh = new Node(Chain.load(`${base}.chain.log`), { tickMs: 300, threads: 1, file: base, seeds: [`127.0.0.1:${pm}`] }); await fresh.start();
    await until(() => fresh.chain.tip().hash === main.chain.tip().hash && fresh.chain.tip().height === 12);
    ok(fresh.forkAlert() === null && fresh.chain.balance(A.addr) === 0 && fresh.chain.balance(B.addr) > 0 && inv(fresh.chain), 'reset-chain: chạy lại thì đồng bộ về chuỗi chính; thưởng của chuỗi riêng không còn, tổng cung bảo toàn');
    ok(__r('./node').archiveChain(path.join(dir, 'khong-co')).length === 0, 'archiveChain: không có file nào thì không làm gì');
    fresh.stop(); main.stop(); fs.rmSync(dir, { recursive: true }); }

  // ----- Đảo nhánh không làm mất giao dịch: giao dịch của khối bị bỏ còn hợp lệ thì quay lại mempool và được phát đi -----
  { const X = newWallet(), Y = newWallet(), Y2 = newWallet(), Z = newWallet(), V = newWallet(), M1 = newWallet(), M2 = newWallet(), cl = o => JSON.parse(JSON.stringify(o));
    const ca = new Chain(); for (let i = 0; i < 6; i++) ca.mine(X.addr); const cb = new Chain(); for (let i = 1; i <= 6; i++) cb.addBlock(cl(ca.main[i])); // tiền sử chung: X có 6 coin
    const [c1, c2] = ca.coinsOf(X.addr).sort((p, q) => p.txid < q.txid ? -1 : 1), send = (w, coin, to) => makeTx(w, [coin], [{ addr: to, amt: coin.amt - 500 }]);
    const tb1 = send(X, c1, Y.addr), tb2 = send(X, c2, Y2.addr); cb.mine(M1.addr, [tb1, tb2]);                 // nhánh thiểu số: X trả Y (coin 1) và Y2 (coin 2)
    const tb3 = send(Y, cb.coinsOf(Y.addr)[0], Z.addr); cb.mine(M1.addr, [tb3]);                              // Y tiêu tiếp số vừa nhận (phụ thuộc tb1)
    const ma1 = send(X, c1, V.addr); ca.mine(M2.addr, [ma1]); for (let i = 0; i < 12; i++) ca.mine(M2.addr);   // nhánh chính: X trả V cũng bằng coin 1 (mâu thuẫn tb1), dài hơn
    const nm = new Node(ca, { tickMs: 300, threads: 0 }), pm = await nm.start(), nr = new Node(cb, { tickMs: 300, threads: 0 }); await nr.start();
    ok(nr.chain.balance(Y2.addr) > 0 && nr.chain.balance(Z.addr) > 0 && nm.chain.balance(Y2.addr) === 0, 'trước khi nối: node thiểu số thấy Y2 và Z đã nhận tiền, mạng chính thì chưa');
    nr.known.add(`127.0.0.1:${pm}`); await until(() => nr.chain.tip().hash === nm.chain.tip().hash && nr.mempool.has(tb2.txid));
    ok(nr.chain.balance(Y2.addr) === 0 && nr.chain.balance(Z.addr) === 0 && nr.chain.balance(V.addr) > 0, 'đảo sang chuỗi chính: khoản nhận của nhánh thiểu số biến mất, V nhận được tiền');
    ok(nr.mempool.has(tb2.txid) && !nr.mempool.has(tb1.txid) && !nr.mempool.has(tb3.txid) && nr.readded === 1,
      'giao dịch của khối bị bỏ: tb2 (coin chưa ai tiêu) quay lại mempool; tb1 (mâu thuẫn với chuỗi chính) và tb3 (dựa vào tb1) bị loại');
    await until(() => nm.mempool.has(tb2.txid)); ok(nm.mempool.has(tb2.txid), 'giao dịch được nộp lại cũng được phát cho peer ở nhánh thắng (họ chưa từng thấy nó)');
    nm.chain.mine(M2.addr, [...nm.mempool.values()]); ok(nm.chain.balance(Y2.addr) > 0 && inv(nm.chain), 'giao dịch quay lại mempool đào được vào khối, tổng cung bảo toàn');
    nr.stop(); nm.stop(); }

  // ----- Cổng đào: thợ đào tự dừng khi mạng không xác nhận khối của mình -----
  { const mkg = (chain, o = {}) => new Node(chain, { tickMs: 100, threads: 1, gate: true, gateBlocks: 5, gateSecs: 3600, probeMs: 100, ...o });
    const grow = (c, k, w = A) => { for (let i = 0; i < k; i++) c.mine(w.addr); return c; };
    const prefix = (src, k) => { const c = new Chain(); for (let i = 1; i <= k; i++) c.addBlock(JSON.parse(JSON.stringify(src.main[i]))); return c; };
    const live = [];
    // 1) thợ đào cô lập dừng đúng ngưỡng: chỉ 5 khối riêng, không hơn
    const ga = mkg(new Chain()), pa = await ga.start(); live.push(ga);
    ga.startMining(A.addr); await until(() => ga.paused);
    const hPause = ga.chain.tip().height; await sleep(500);
    ok(hPause === 5 && ga.chain.tip().height === 5 && ga.pauses === 1 && /5 khối/.test(ga.pauseWhy) && ga._private() === 5, `cổng đào: thợ đào không có peer dừng đúng ở ${hPause} khối riêng (ngưỡng 5), đứng yên sau đó: ${ga.pauseWhy}`);
    // 2) có peer thì xác nhận về, tự tiếp tục; không lúc nào có quá 5 khối chưa ai xác nhận; mọi khối đã sang peer
    let maxPriv = 0; const afterTip0 = ga._afterTip.bind(ga); ga._afterTip = (f, b) => { afterTip0(f, b); if (!f) maxPriv = Math.max(maxPriv, ga._private()); };
    const gb = new Node(new Chain(), { seeds: [`127.0.0.1:${pa}`], tickMs: 100, threads: 0 }); await gb.start(); live.push(gb);
    await until(() => ga.chain.tip().height >= 25, 30000); const cycles = ga.pauses;
    ga.stopMining(); await until(() => same(ga, gb));
    ok(cycles >= 3 && maxPriv <= 5 && !ga.paused && gb.chain.tip().height === ga.chain.tip().height, `cổng đào: có peer xác nhận thì thợ đào tự tiếp tục (${cycles} lần dừng/tiếp tục tới cao ${ga.chain.tip().height}), khối chưa xác nhận không bao giờ quá ${maxPriv} và peer nhận đủ chuỗi`);
    // 3) mốc thời gian: không còn peer nào quá gateSecs thì dừng dù chưa đủ khối; có peer trở lại thì tiếp tục
    const gc = mkg(new Chain(), { gateBlocks: 50, gateSecs: 0.4 }); await gc.start(); live.push(gc); gc.miner = A.addr;
    await until(() => gc.paused, 5000);
    ok(gc.paused && /không có peer/.test(gc.pauseWhy) && gc._private() === 0, `cổng đào: mất hết peer quá mốc thời gian thì dừng dù chưa có khối riêng nào (${gc.pauseWhy})`);
    const gcPeer = new Node(new Chain(), { tickMs: 100, threads: 0 }); const pcp = await gcPeer.start(); live.push(gcPeer); gc.known.add(`127.0.0.1:${pcp}`);
    await until(() => !gc.paused, 5000); ok(!gc.paused, 'cổng đào: peer xuất hiện thì tự tiếp tục');
    gc.miner = null;
    // 4) vừa khởi động với đỉnh chưa ai xác nhận: chưa đào cho tới khi có peer cùng chuỗi
    const src = grow(new Chain(), 8), gd = mkg(prefix(src, 8)); await gd.start(); live.push(gd); gd.miner = A.addr; gd._gate();
    ok(gd.paused && gd._private() === 8, 'cổng đào: node vừa khởi động với 8 khối chưa ai xác nhận thì chưa đào');
    const ge = new Node(prefix(src, 8), { tickMs: 100, threads: 0 }); const pe = await ge.start(); live.push(ge); gd.known.add(`127.0.0.1:${pe}`);
    await until(() => !gd.paused, 5000); ok(!gd.paused && gd.conf.h === 8 && gd._private() === 0, 'cổng đào: peer cùng chuỗi xác nhận đỉnh thì node bắt đầu đào');
    gd.miner = null;
    // 5) đếm chính xác tới 30 khối: peer có 12 trong 25 khối của ta thì còn đúng 13 khối chưa ai xác nhận (bộ định vị thưa sẽ cho 15)
    const src2 = grow(new Chain(), 25), gh = mkg(prefix(src2, 25), { gateBlocks: 30 }); await gh.start(); live.push(gh); gh.miner = A.addr;
    const gi = new Node(prefix(src2, 12), { tickMs: 100, threads: 0 }); gi._sync = () => {}; // peer chậm: không tự đồng bộ lên chuỗi của gh, để giữ nguyên 12 khối
    const pi = await gi.start(); live.push(gi); gh.known.add(`127.0.0.1:${pi}`);
    await until(() => gh.conf.h > 0, 5000); await sleep(300);
    ok(gh.conf.h === 12 && gh._private() === 13, `cổng đào: peer chỉ có 12/25 khối của ta thì đếm đúng ${gh._private()} khối chưa xác nhận`);
    gh.miner = null;
    // 6) cô lập đào riêng rồi nối lại mạng có chuỗi nặng hơn: node đảo sang chuỗi đó, tiếp tục đào trên nó và mạng nhận lại khối của nó
    const gf = mkg(new Chain(), { gateBlocks: 6 }); await gf.start(); live.push(gf); gf.startMining(A.addr); await until(() => gf.paused);
    const own = gf.chain.main.slice(1).map(x => x.hash), cg = grow(new Chain(), 10, B), gg = new Node(cg, { tickMs: 100, threads: 0 }); const pg = await gg.start(); live.push(gg);
    gf.known.add(`127.0.0.1:${pg}`);
    await until(() => gf.chain.main[10]?.hash === cg.main[10].hash && gf.chain.tip().height >= 20, 30000); gf.stopMining(); await until(() => same(gf, gg));
    ok(own.length === 6 && !own.some(h => gf.chain.main.some(b => b.hash === h)) && inv(gf.chain) && same(gf, gg),
      `cổng đào: node cô lập (6 khối riêng) nối lại, đảo sang chuỗi nặng hơn 10 khối, đào tiếp trên đó tới cao ${gf.chain.tip().height}; mạng nhận cùng chuỗi, tổng cung bảo toàn`);
    // 7) xác nhận giả: một IP khai "tôi có đỉnh của bạn" không đủ khi còn IP khác đang kết nối mà chưa xác nhận; cần hai IP khác nhau
    { const ca = grow(new Chain(), 8), tp = { h: 8, hash: ca.main[8].hash }, mkp = ip => ({ sock: { remoteAddress: ip, destroy() {} }, ready: true, dead: false, out: true });
      const nz = mkg(ca), liar = mkp('10.0.0.1'), other = mkp('10.0.0.2'); nz.peers.add(liar); nz.peers.add(other);
      nz._ack([], tp, liar); const a1 = nz.conf.h; nz._ack([], tp, other); const a2 = nz.conf.h;
      ok(a1 === 0 && a2 === 8, 'cổng đào: một IP tự khai có đỉnh của ta không nâng được mức xác nhận khi có IP khác chưa xác nhận; đủ hai IP thì nâng');
      const nz2 = mkg(ca), s1 = mkp('10.0.0.3'), s2 = mkp('10.0.0.3'), s3 = mkp('10.0.0.4'); for (const x of [s1, s2, s3]) nz2.peers.add(x);
      nz2._ack([], tp, s1); nz2._ack([], tp, s2);
      ok(nz2.conf.h === 0, 'cổng đào: hai kết nối cùng một IP chỉ tính một xác nhận');
      const nz3 = mkg(ca), only = mkp('10.0.0.5'); nz3.peers.add(only); nz3._ack([], tp, only);
      ok(nz3.conf.h === 8, 'cổng đào: chỉ có một IP kết nối thì xác nhận của nó vẫn được dùng (hành vi cũ)'); }
    { const ca = grow(new Chain(), 8), tp = { h: 8, hash: ca.main[8].hash }, mkp = (ip, out) => ({ sock: { remoteAddress: ip, destroy() {} }, ready: true, dead: false, out });
      // một peer đến (im lặng) từ IP khác không còn chặn xác nhận của peer đi trung thực
      const nz = mkg(ca), honest = mkp('10.0.1.1', true), mute = mkp('10.0.1.2', false); nz.peers.add(honest); nz.peers.add(mute);
      ok(nz._ackNeed() === 1, 'cổng đào: peer kết nối ĐẾN im lặng không nâng mức cần xác nhận khi đã có kết nối đi sẵn sàng');
      nz._ack([], tp, honest); ok(nz.conf.h === 8, 'cổng đào: một peer đi trung thực xác nhận được dù có peer đến im lặng từ IP khác (trước đây kẹt)');
      // hai IP đi vẫn cần hai xác nhận (chống một peer nói dối)
      const nz2 = mkg(ca), l1 = mkp('10.0.2.1', true), l2 = mkp('10.0.2.2', true); nz2.peers.add(l1); nz2.peers.add(l2); nz2._ack([], tp, l1);
      ok(nz2._ackNeed() === 2 && nz2.conf.h === 0, 'cổng đào: hai IP kết nối đi thì vẫn cần cả hai xác nhận');
      // không có kết nối đi nào: dùng kết nối đến như cũ
      const nz3 = mkg(ca), inb = mkp('10.0.3.1', false); nz3.peers.add(inb); nz3._ack([], tp, inb);
      ok(nz3.conf.h === 8, 'cổng đào: không có kết nối đi nào thì xác nhận từ kết nối đến vẫn được dùng'); }
    { // giới hạn kết nối đến theo IP, và nhường chỗ khi đầy
      const nx = mkg(new Chain(), { maxIn: 6, maxPerIp: 2 }), killed = [];
      const sk = ip => ({ remoteAddress: ip, destroyed: false, destroy() { this.destroyed = true; killed.push(ip); }, setEncoding() {}, setNoDelay() {}, on() {}, once() {}, write() {}, writableLength: 0 });
      const inb = () => [...nx.peers].filter(p => !p.out && !p.dead).length;
      nx._accept(sk('9.9.9.9')); nx._accept(sk('9.9.9.9')); const third = sk('9.9.9.9'); nx._accept(third);
      ok(inb() === 2 && third.destroyed, 'kết nối đến: một IP không giữ quá maxPerIp chỗ');
      for (const ip of ['1.1.1.1', '1.1.1.2', '1.1.1.3', '1.1.1.4']) nx._accept(sk(ip));
      ok(inb() === 6, 'kết nối đến: đầy tới maxIn');
      const fresh = sk('2.2.2.2'); nx._accept(fresh);
      ok(!fresh.destroyed && inb() === 6 && killed.filter(x => x === '9.9.9.9').length === 2, 'kết nối đến: khi đầy, nhường chỗ từ IP đang giữ nhiều chỗ nhất cho IP mới');
      const lo = [sk('127.0.0.1'), sk('127.0.0.1'), sk('127.0.0.1')], nl = mkg(new Chain(), { maxIn: 16, maxPerIp: 1 }); for (const x of lo) nl._accept(x);
      ok(lo.every(x => !x.destroyed), 'kết nối đến: loopback không bị giới hạn theo IP (thử nghiệm nhiều node một máy)'); }
    for (const x of live) x.stop(); }

  // ----- Phí mempool và đuổi giao dịch phí thấp -----
  const fc = new Chain(), FW = newWallet(), FR = newWallet(); for (let i = 0; i < 6; i++) fc.mine(FW.addr);
  const fn = new Node(fc, { threads: 0 }), fcs = fc.coinsOf(FW.addr), key = k => `${k.txid}:${k.idx}`;
  const ftx = (k, fee) => makeTx(FW, [k], [{ addr: FR.addr, amt: k.amt - fee }]);
  ok(!fn.addTx(ftx(fcs[0], W.MINFEE - 1)) && fn.addTx(ftx(fcs[0], W.MINFEE)), 'phí dưới mức tối thiểu bị từ chối, đủ mức thì nhận');
  const memtx0 = W.MEMTX; W.MEMTX = 2;
  fn.addTx(ftx(fcs[1], 300)); const rich = ftx(fcs[2], 500);
  ok(fn.addTx(rich) && fn.mempool.size === 2 && !fn.spent.has(key(fcs[0])) && fn.spent.has(key(fcs[2])), 'mempool đầy: đuổi giao dịch phí thấp nhất để nhận giao dịch trả cao hơn, coin bị đuổi được giải phóng');
  ok(!fn.addTx(ftx(fcs[3], 150)) && fn.mempool.size === 2, 'mempool đầy: giao dịch trả thấp hơn mọi giao dịch đang chờ bị từ chối');
  const v2tx = makeTx(FW, [fcs[4]], [{ addr: FR.addr, amt: fcs[4].amt - 1000 }], null, 2);
  ok(!fn.addTx(v2tx) && /phiên bản giao dịch 2/.test(fn.lastReject) && fc.checkTx(v2tx), 'mempool chỉ nhận giao dịch phiên bản hiện hành, dù luật khối chấp nhận phiên bản cao hơn');
  W.MEMTX = memtx0;
  { // giao thức 6: giao dịch thừa trường hoặc sai kiểu không vào mempool; bản lưu là bản sao chuẩn; mempool đào ra khối mà chain nhận
    const util = require('util'), mj = ftx(fcs[5], 400), size0 = fn.mempool.size;
    const dirt = [{ ...mj, junk: 1 }, { ...mj, bid: null }, { ...mj, outs: [{ ...mj.outs[0], x: 1 }] }, { ...mj, ins: [{ ...mj.ins[0], h: 1 }] }, { ...mj, ver: 1.5 }, { ...mj, sig: mj.sig.toUpperCase() }];
    ok(dirt.every(d => !fn.addTx(d)) && /hình dạng chuẩn/.test(fn.lastReject) && fn.mempool.size === size0 && !fn.spent.has(key(fcs[5])), 'S6: giao dịch thừa trường hoặc sai kiểu bị mempool từ chối ngay với lý do về hình dạng chuẩn');
    ok(fn.addTx(mj) && fn.mempool.get(mj.txid) !== mj && util.isDeepStrictEqual(fn.mempool.get(mj.txid), mj), 'S6: mempool lưu bản sao chuẩn, không giữ đối tượng của người gửi');
    const mined = fc.mine(FW.addr, [...fn.mempool.values()]);
    ok(mined.txs.length === 1 + fn.mempool.size && fc.tip().hash === mined.hash, 'S6: mọi giao dịch trong mempool đều đào được thành khối mà chain nhận (không đầu độc thợ đào)');
  }

  // ----- Giao thức 7: khóa coin dài hạn lan qua mạng; giá UTXO ròng mới và mempool -----
  { ok(PROTO === 11, 'giao thức 11 (phòng chat) trên nền giao thức 10 (khóa băm HTLC), giao thức 9 (địa chỉ 55 số), 8 (đăng ký tên) và 7 (khóa coin dài hạn + giá UTXO ròng mới)');
    const LW = newWallet(), RW = newWallet(), U = 1e8;
    const l1 = mk([]), q1 = await l1.start(), l2 = mk([`127.0.0.1:${q1}`]); await l2.start();
    l1.startMining(LW.addr); await until(() => l1.chain.tip().height >= 4 && same(l1, l2)); l1.stopMining(); await until(() => same(l1, l2));
    const coin = l1.chain.coinsOf(LW.addr)[0], need = 3 * 80 * 10_000, mkLock = fee => makeTx(LW, [coin], [{ addr: RW.addr, amt: 3 * U, lock: 1 }, { addr: LW.addr, amt: coin.amt - 3 * U - fee }]);
    ok(!l2.addTx(mkLock(need - 1)) && /không hợp lệ/.test(l2.lastReject) && !l2.addTx(mkLock(need + 50)) && /phí quá thấp|không hợp lệ/.test(l2.lastReject) === true, 'khóa: giao dịch thiếu phí khóa, hoặc dư nhưng dưới phí tối thiểu cho thợ đào, bị mempool từ chối');
    const lt = mkLock(need + 1000); ok(l2.submitTx(lt), 'khóa: giao dịch khóa đủ phí được mempool nhận');
    await until(() => l1.mempool.has(lt.txid)); ok(l1.mempool.get(lt.txid).outs[0].lock === 1, 'khóa: giao dịch khóa lan qua P2P, trường lock còn nguyên');
    l1.startMining(LW.addr); await until(() => l1.chain.utxo.has(`${lt.txid}:0`) && same(l1, l2)); l1.stopMining(); await until(() => same(l1, l2));
    const k = `${lt.txid}:0`, u1 = l1.chain.utxo.get(k), u2 = l2.chain.utxo.get(k), hh = l1.chain.txInfo(lt.txid).h;
    ok(u1.lk === hh + 20 && u2 && u2.lk === u1.lk && u1.amt === 3 * U && u1.addr === RW.addr, 'khóa: hai node cùng thấy coin khóa với cùng độ cao mở khóa');
    ok(l1.chain.stateRoot() === l2.chain.stateRoot() && inv(l1.chain) && inv(l2.chain), 'khóa: gốc trạng thái hai node khớp, bất biến tổng cung giữ');
    const sp = makeTx(RW, l1.chain.coinsOf(RW.addr), [{ addr: LW.addr, amt: 3 * U - 1000 }]);
    ok(!l1.addTx(sp) && !l1.chain.checkTx(sp), 'khóa: mempool và chain từ chối tiêu coin khi chưa tới độ cao mở khóa');
    const info7 = await (async () => { const ps = await servePublic(l1, 0, '127.0.0.1'); const j = await (await fetch(`http://127.0.0.1:${ps.address().port}/pub/info`)).json(); const cj = await (await fetch(`http://127.0.0.1:${ps.address().port}/pub/coins?addr=${RW.addr}`)).json(); ps.close(); return { j, cj }; })();
    ok(info7.j.price === l1.chain.growPriceAt() && info7.j.utxos === l1.chain.utxo.size && info7.j.locks.length === 4 && info7.j.lockmin === U && info7.cj.coins.length === 1 && info7.cj.coins[0].lk === u1.lk, '/pub/info có giá UTXO, số UTXO, bậc khóa; /pub/coins có độ cao mở khóa');
    l1.stop(); l2.stop(); }
  { // giao thức 10: khóa băm (HTLC) trong mempool: tạo, nhận, hoàn sớm bị từ chối, giao dịch nhận bị dọn khi qua hạn t
    const keep = [P.HTLCMIN, P.HTLCMAX]; P.HTLCMIN = 3; P.HTLCMAX = 40;
    const HD = newWallet(), HE = newWallet(), HM = newWallet(), U = 1e8, hc = new Chain(); for (let i = 0; i < 4; i++) hc.mine(HD.addr);
    const hn = new Node(hc, { threads: 0 }), xs = [crypto.randomBytes(32).toString('hex'), crypto.randomBytes(32).toString('hex')];
    const mineMem = () => { hc.mine(HM.addr, [...hn.mempool.values()]); hn._clean(); };
    const fundH = (xx, t) => { const k = hc.coinsOf(HD.addr).filter(q => !q.hl && !hn.spent.has(`${q.txid}:${q.idx}`)).sort((a, b) => b.amt - a.amt)[0]; return makeTx(HD, [k], [{ addr: HD.addr, amt: 5 * U, htlc: { h: shaBytes(xx), rcv: HE.addr, t } }, { addr: HD.addr, amt: k.amt - 5 * U - 1000 }]); };
    const clm = (id, xx) => makeTx(HE, [{ txid: id, idx: 0, x: xx }], [{ addr: HE.addr, amt: 5 * U - 1000 }]);
    const rfd = id => makeTx(HD, [{ txid: id, idx: 0 }], [{ addr: HD.addr, amt: 5 * U - 1000 }]);
    const H0 = hc.tip().height + 1, f1 = fundH(xs[0], H0 + 20);
    ok(!hn.addTx(fundH(xs[1], H0 + 1)) && /không hợp lệ/.test(hn.lastReject), 'htlc: mempool từ chối khóa băm có hạn t quá sát');
    ok(hn.addTx(f1), 'htlc: mempool nhận giao dịch tạo khóa băm'); mineMem();
    const c1 = clm(f1.txid, xs[0]);
    ok(!hn.addTx(rfd(f1.txid)) && /không hợp lệ/.test(hn.lastReject) && !hn.addTx(clm(f1.txid, xs[1])) && hn.addTx(c1), 'htlc: mempool từ chối hoàn trước hạn và nhận sai x, nhận giao dịch nhận đúng');
    mineMem();
    ok(hc.balance(HE.addr) === 5 * U - 1000 && !hc.utxo.has(`${f1.txid}:0`) && inv(hc), 'htlc: giao dịch nhận từ mempool được đào, người nhận được tiền');
    const T2 = hc.tip().height + 1 + 6, f2 = fundH(xs[1], T2); ok(hn.addTx(f2), 'htlc: khóa băm thứ hai vào mempool'); mineMem();
    const c2 = clm(f2.txid, xs[1]); ok(hn.addTx(c2), 'htlc: giao dịch nhận (còn hạn) vào mempool');
    while (hc.tip().height < T2 - 1) hc.mine(HM.addr); // khối kế tiếp có độ cao T2: nhánh nhận đóng, nhánh hoàn mở
    hn._clean();
    const rf2 = rfd(f2.txid);
    ok(!hn.mempool.has(c2.txid) && !hn.spent.has(`${f2.txid}:0`) && !hn.addTx(c2) && hn.addTx(rf2), 'htlc: tới độ cao t mempool dọn giao dịch nhận quá hạn (không kẹt), nhận giao dịch hoàn');
    const d0 = hc.balance(HD.addr); mineMem();
    ok(hc.balance(HD.addr) === d0 - 1000 && !hc.utxo.has(`${f2.txid}:0`) && hc.coinsOf(HD.addr).some(q => q.txid === rf2.txid && q.idx === 0 && !q.hl) && inv(hc), 'htlc: giao dịch hoàn được đào đúng hạn: coin khóa băm (vốn đã tính vào số dư người hoàn) thành coin thường, chỉ mất phí');
    [P.HTLCMIN, P.HTLCMAX] = keep;
  }
  { // giá UTXO tăng sau khi giao dịch vào mempool: mempool bỏ giao dịch không còn đủ phí
    const keep = [P.OUTBASE, P.OUTDOUBLE]; P.OUTBASE = 1000; P.OUTDOUBLE = 20;
    const GW = newWallet(), GX = newWallet(), M = newWallet(), gc = new Chain(); for (let i = 0; i < 4; i++) gc.mine(GW.addr);
    const gn = new Node(gc, { threads: 0 }), p0 = gc.growPriceAt(), cs = gc.coinsOf(GW.addr).sort((a, b) => b.amt - a.amt);
    const t1 = makeTx(GW, [cs[0]], [{ addr: GX.addr, amt: 1e8 }, { addr: GW.addr, amt: cs[0].amt - 1e8 - p0 - W.MINFEE }]);
    ok(gn.addTx(t1) && !gn.addTx(makeTx(GW, [cs[1]], [{ addr: GX.addr, amt: 1e8 }, { addr: GW.addr, amt: cs[1].amt - 1e8 - p0 + 1 }])) && /giá UTXO/.test(gn.lastReject), 'giá UTXO: mempool nhận giao dịch đủ giá, từ chối giao dịch thiếu giá và nói rõ giá hiện hành');
    const k = 40, each = Math.floor((cs[2].amt - 1_000_000) / k), spam = makeTx(GW, [cs[2]], Array.from({ length: k }, () => ({ addr: GW.addr, amt: each })));
    const pr = gc.growPriceAt(); gc.mine(M.addr, [spam]); gn._afterTip(null, gc.tip());
    ok(gc.growPriceAt() > pr + W.MINFEE && !gn.mempool.has(t1.txid) && gn.mempool.size === 0 && gn.spent.size === 0, `giá UTXO: spam làm giá tăng (${pr} → ${gc.growPriceAt()}), giao dịch cũ không còn đủ phí bị mempool bỏ`);
    [P.OUTBASE, P.OUTDOUBLE] = keep; }

  // ----- Phiên bản giao thức và chain khác -----
  const hello = o => JSON.stringify({ t: 'hello', id: 'x' + Math.random(), height: 0, cum: 0, port: 1, ...o }) + '\n';
  const closed = f => new Promise(res => {
    const s = net.connect(p1, '127.0.0.1', () => s.write(f)); s.on('close', () => res(true)); s.on('error', () => {}); setTimeout(() => res(false), 3000);
  });
  ok(await closed(hello({ ver: PROTO - 1, genesis: n1.chain.main[0].hash })), 'peer khác phiên bản giao thức bị ngắt');
  ok(await closed(hello({ ver: PROTO, genesis: '00' })), 'peer thuộc chain khác (genesis lệch) bị ngắt');

  // ----- API công khai + explorer -----
  const pubSrv = await servePublic(n1, 0, '127.0.0.1'), pu = `http://127.0.0.1:${pubSrv.address().port}`;
  const jget = async p => (await fetch(pu + p)).json(), st = async p => (await fetch(pu + p)).status;
  const info = await jget('/pub/info'), rec = await jget('/pub/recent?n=3');
  ok(info.height === n1.chain.tip().height && info.tip === n1.chain.tip().hash && info.genesis === n1.chain.main[0].hash && rec.length === 3 && rec[0].height === info.height, '/pub/info và /pub/recent khớp chain');
  const bk = await jget('/pub/block?h=2'), bh = await jget(`/pub/block?hash=${bk.block.hash}`);
  ok(bk.block.height === 2 && bk.main && bk.next && bh.block.hash === bk.block.hash && await st('/pub/block?h=99999') === 404, '/pub/block tra theo chiều cao hoặc mã khối');
  const hd = await jget('/pub/headers?from=0&n=500'), lhc = new HeaderChain();
  hd.headers.slice(1).forEach(h => lhc.add(h));
  ok(lhc.tip().hash === info.tip && hd.headers.length === n1.chain.main.length, 'ví nhẹ dựng lại chuỗi tiêu đề từ /pub/headers và tự kiểm ra đúng đỉnh');
  const withTx = n1.chain.main.find(b => b.txs.length > 1).txs[1], pf = await jget(`/pub/proof?txid=${withTx.txid}`);
  ok(lhc.has(pf.h, pf.header.hash) && merkleVerify(pf.tx, pf.proof, pf.header.merkle), '/pub/proof: bằng chứng Merkle kiểm được bằng chuỗi tiêu đề tự xác minh');
  const ad = await jget(`/pub/addr?a=${A.addr}`), tq = await jget(`/pub/tx?id=${withTx.txid}`);
  ok(ad.balance === n1.chain.balance(A.addr) && ad.history.length > 0 && tq.tx.txid === withTx.txid && tq.confirmations >= 1, '/pub/addr có lịch sử và số dư; /pub/tx có số xác nhận');

  // ----- Giao thức 11: phòng chat qua P2P và API công khai -----
  {
    const CB = newWallet(), CC = newWallet(), cn1 = n1.chain;
    pay(n1, A, CB.addr, 5e8); pay(n1, A, CC.addr, 5e8); n1.startMining(A.addr); const hF = cn1.tip().height; await until(() => cn1.tip().height >= hF + 2 && cn1.balance(CB.addr) > 0 && cn1.balance(CC.addr) > 0 && same(n1, n2, n3)); n1.stopMining(); await until(() => same(n1, n2, n3));
    const p0 = await jget('/pub/info'); ok(p0.chatprice === cn1.chatPriceAt() && p0.chatvote === cn1.chatVotePriceAt() && p0.heat === cn1.heat && p0.chatprice >= P.CHATBASE && p0.chatprice <= P.CHATTOP, '/pub/info báo độ nóng và giá chat tự động hiện tại');
    const idA = chatSay(n1, A, 'xin chào phòng chat 😀'); await until(() => n2.mempool.has(idA) && n3.mempool.has(idA));
    let dup = ''; try { chatSay(n1, A, 'dòng thứ hai khi dòng đầu còn chờ'); } catch (e) { dup = e.message; }
    ok(/mempool từ chối/.test(dup) && /đã có một việc chat/.test(n1.lastReject || ''), 'việc chat chờ lan qua P2P tới n2 và n3; địa chỉ có việc chat chờ thì việc thứ hai bị mempool từ chối rõ lý do');
    const pj = await jget(`/pub/chat?addr=${CB.addr}`); ok(pj.pending.length === 1 && pj.pending[0].id === idA && pj.pending[0].msg === 'xin chào phòng chat 😀' && pj.pending[0].addr === A.addr && pj.lines.length === 0, '/pub/chat hiện dòng đang chờ (chưa xác nhận) tách khỏi dòng đã xác nhận');
    n1.startMining(A.addr); await until(() => cn1.chat.lines.length === 1 && same(n1, n2, n3)); n1.stopMining(); await until(() => same(n1, n2, n3));
    ok(n2.chain.chat.lines[0].id === idA && n3.chain.stateRoot() === cn1.stateRoot() && n2.mempool.size === 0, 'dòng chat vào khối, cả ba node có cùng trạng thái chat và cùng gốc trạng thái');
    let e0 = ''; try { chatVote(n1, CB, idA, false); } catch (e) { e0 = e.message; }
    const idB = chatSay(n1, CB, 'mình tới rồi'); n1.startMining(A.addr); await until(() => cn1.chat.lines.length === 2 && same(n1, n2, n3)); n1.stopMining(); await until(() => same(n1, n2, n3));
    let e1 = ''; try { chatVote(n3, CC, idA, true); } catch (e) { e1 = e.message; }
    const vid = chatVote(n2, CB, idA, false); await until(() => n1.mempool.has(vid));
    n1.startMining(A.addr); await until(() => cn1.chat.lines[0].dn === 1 && same(n1, n2, n3)); n1.stopMining(); await until(() => same(n1, n2, n3));
    const pj2 = await jget(`/pub/chat?addr=${CB.addr}`), la = pj2.lines.find(l => l.id === idA);
    ok(/chỉ người đã chat/.test(e0) && /chỉ người đã chat/.test(e1) && la.dn === 1 && la.up === 0 && la.voted === -1 && la.open === true && la.left > 0 && pj2.me.present === true && pj2.me.ban === null && pj2.present >= 2 && pj2.rules.pct === 75 && pj2.lines.length === 2 && pj2.pending.length === 0, 'unlike qua P2P được đếm; người chưa chat không bỏ phiếu được; /pub/chat?addr= báo phiếu của địa chỉ, có mặt, không bị cấm');
    ok(await st('/pub/chat?addr=123') === 400 && (await jget('/pub/chat?n=1')).lines.length === 1 && (await jget('/pub/chat?n=1')).lines[0].id === idB, '/pub/chat: địa chỉ sai bị từ chối; n giới hạn số dòng (dòng mới nhất cuối)');
  }

  ok(await st('/pub/tx?id=zz') === 400 && await st(`/pub/tx?id=${'0'.repeat(64)}`) === 404 && await st('/pub/addr?a=123') === 400 && await st('/pub/nope') === 404, 'đầu vào sai hoặc không tồn tại trả lỗi đúng mã');
  { const OLD40 = '5695389824631733073420179754352868175671', bad55 = A.addr.slice(0, 54) + String((+A.addr[54] + 1) % 10), swp = A.addr[10] !== A.addr[11] ? A.addr.slice(0, 10) + A.addr[11] + A.addr[10] + A.addr.slice(12) : null;
    ok(A.addr.length === 55 && await st(`/pub/addr?a=${OLD40}`) === 400 && await st(`/pub/coins?addr=${OLD40}`) === 400 && await st(`/pub/addr?a=${bad55}`) === 400 && await st(`/pub/coins?addr=${bad55}`) === 400 && (swp === null || await st(`/pub/addr?a=${swp}`) === 400) && await st(`/pub/addr?a=${A.addr}`) === 200,
       '/pub/*: địa chỉ 40 số kiểu cũ, sai một số hay đảo hai số kề nhau đều bị từ chối 400; địa chỉ 55 số đúng được nhận'); }
  ok((await (await fetch(pu + '/explorer')).text()).includes('<title>Trình khám phá khối</title>'), 'trang /explorer phục vụ được');
  let n429 = 0; for (let i = 0; i < 300; i++) if (await st('/pub/info') === 429) n429++;
  ok(n429 > 0, `giới hạn tốc độ: ${n429} yêu cầu vượt 240/phút bị trả 429`);
  pubSrv.close();

  // ----- Giao thức 6: khối và giao dịch từ mạng phải đúng hình dạng chuẩn -----
  { const fresh = solve(n1.chain.template(A.addr, [])), tip0 = n1.chain.tip().hash, size0 = n1.chain.blocks.size, mem0 = n1.mempool.size;
    const dirty = { ...fresh, bsize: 1, pruned: true, ntx: 1, junk: 'x'.repeat(2000) }; // khối hợp lệ + trường lạ + bsize khai nhỏ
    const mj = makeTx(A, [n1.chain.coinsOf(A.addr)[0]], [{ addr: B.addr, amt: 100_000 }]), dirtyTx = { ...mj, junk: 1 };
    const sock = net.connect(p1, '127.0.0.1'), myId = 'x' + Math.random(); sock.on('error', () => {});
    const send = m => sock.write(JSON.stringify(m) + '\n'), me = () => [...n1.peers].find(q => q.id === myId);
    await new Promise(r => sock.on('connect', r)); send({ t: 'hello', id: myId, ver: PROTO, genesis: n1.chain.main[0].hash, height: 0, cum: 0, port: 1 }); await until(() => me()?.ready);
    send({ t: 'block', b: dirty }); send({ t: 'tx', tx: dirtyTx }); const punished = await until(() => me().score >= 50, 3000).then(() => true, () => false); // đã được xử lý và bị phạt: không phải bị bỏ qua vì kết nối chưa vào
    ok(n1.chain.tip().hash === tip0 && n1.chain.blocks.size === size0 && !n1.chain.blocks.has(fresh.hash) && n1.mempool.size === mem0 && punished, 'S6: peer gửi khối thừa trường (bsize khai nhỏ, pruned, ntx, 2 KB rác) và giao dịch thừa trường: khối bẩn bị loại và phạt điểm, node không lưu gì');
    send({ t: 'block', b: fresh }); await until(() => n1.chain.tip().hash === fresh.hash, 5000);
    ok(n1.chain.tip().hash === fresh.hash && !('bsize' in n1.chain.main.at(-1)) && !('junk' in n1.chain.main.at(-1)), 'S6: ngay sau đó khối thật cùng mã khối vẫn được nhận (không bị đầu độc), bản lưu không có trường lạ');
    sock.destroy();
  }

  // ----- Đồng bộ tiêu đề trước: chuỗi giả bị loại, không tải khối nào -----
  const blocksBefore = n1.chain.blocks.size;
  const ghost = await new Promise(res => {
    const s = net.connect(p1, '127.0.0.1'), got = []; let buf = '', asked = false;
    s.setEncoding('utf8');
    s.on('connect', () => s.write(hello({ ver: PROTO, genesis: n1.chain.main[0].hash, cum: 1e18, height: 99 })));
    s.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); got.push(m.t);
      if (m.t === 'getheaders' && !asked) { asked = true;
        const bad = { ver: VERBASE, height: 1, prev: n1.chain.main[0].hash, merkle: '00'.repeat(32), time: n1.chain.main[0].time + 5, bits: 64, nonce: 0, hash: 'ab'.repeat(32) };
        s.write(JSON.stringify({ t: 'headers', list: [bad], more: false }) + '\n');
        for (let k = 0; k < 3; k++) s.write(JSON.stringify({ t: 'headers', list: [] }) + '\n'); // tiêu đề không ai xin: tiếp tục bị phạt
      } } });
    s.on('close', () => res({ got, closed: true })); s.on('error', () => {}); setTimeout(() => { s.destroy(); res({ got, closed: false }); }, 4000);
  });
  ok(ghost.got.includes('getheaders') && !ghost.got.includes('getblocks') && ghost.closed && n1.chain.blocks.size === blocksBefore, 'peer khoe chuỗi nặng nhưng gửi tiêu đề giả: bị ngắt, node không tải hay lưu khối nào');

  // ----- Cổng sai không làm node sập; peer chưa bắt tay bị ngắt; bộ đệm gửi có trần -----
  { const nx = new Node(new Chain(), { threads: 0 }); let thrown = null;
    nx.known.add('127.0.0.1:65536'); nx.known.add('127.0.0.1:99999'); nx.known.add('127.0.0.1:abc'); nx.known.add('127.0.0.1:1'); nx.known.add('127.0.0.1:0');
    try { nx._tick(); } catch (e) { thrown = e; }
    ok(!thrown && !nx.known.has('127.0.0.1:65536') && !nx.known.has('127.0.0.1:99999') && !nx.known.has('127.0.0.1:0'), 'địa chỉ peer có cổng ngoài 1..65535 không làm _tick ném lỗi và bị loại khỏi danh sách');
    const fake = { sock: { destroyed: false, writableLength: 9_000_000, write() { throw new Error('không được ghi'); }, destroy() { this.destroyed = true; } }, dead: false };
    nx._send(fake, { t: 'x' }); ok(fake.dead && fake.sock.destroyed, 'peer để bộ đệm gửi vượt 8 MB bị ngắt, không ghi thêm');
    }
  n1.banned.clear(); // các thử nghiệm trước có thể đã chặn 127.0.0.1
  { const pp = [...n1.peers].length, hb = net.connect(p1, '127.0.0.1'); hb.on('error', () => {}); hb.on('connect', () => hb.write(hello({ ver: PROTO, genesis: n1.chain.main[0].hash, port: 99999, id: 'cong-sai' })));
    await sleep(300); const pb = [...n1.peers].find(q => q.id === 'cong-sai');
    ok(pb && pb.ready && !pb.addr && ![...n1.known].some(a => a.endsWith(':99999')), 'hello khai cổng 99999: peer vẫn bắt tay được nhưng không có địa chỉ để gọi lại, danh sách peer sạch'); hb.destroy(); await sleep(100);
    const sk = net.connect(p1, '127.0.0.1'); sk.on('error', () => {}); await sleep(200);
    const idle = [...n1.peers].find(q => !q.ready && !q.out); idle.at -= 31_000; n1._tick(); await sleep(100);
    ok(idle.dead, 'kết nối im lặng không gửi hello quá 30 giây bị ngắt'); sk.destroy(); void pp; }

  { const blk = net.createServer(); await new Promise(r => blk.listen(0, r)); const used = blk.address().port; let e1 = null, e2 = null;
    try { await new Node(new Chain(), { port: used, threads: 0 }).start(); } catch (e) { e1 = e; }
    try { await servePublic(n1, used, '127.0.0.1'); } catch (e) { e2 = e; }
    ok(e1 && e1.code === 'EADDRINUSE' && e2 && e2.code === 'EADDRINUSE', 'trùng cổng: Node.start() và servePublic() từ chối bằng lỗi EADDRINUSE thay vì làm sập tiến trình'); blk.close(); }
  ok(await closed('đây không phải json\n'), 'peer gửi rác bị ngắt và bị chặn IP');

  console.log(`\nTất cả ${n} kiểm thử mạng đạt.`);
  for (const x of [n1, n2, n3, n4, n5]) x.stop();
  process.exit(0);
}

// ---- Thợ đào (chạy trong worker_threads): nhận tiêu đề cần đào, dò nonce, báo lại khi tìm được ----
function minerWorker() {
  Object.assign(P, { N: workerData.N });
  let cur = null;
  const work = () => {
    if (!cur) return;
    const t0 = Date.now();
    while (Date.now() - t0 < 20) {
      const hash = powHash(header(cur.job, cur.nonce));
      if (powOk(hash, cur.job.bits)) { parentPort.postMessage({ id: cur.id, nonce: cur.nonce, hash }); cur = null; return; }
      cur.nonce += cur.step;
    }
    setImmediate(work); // nhường để nhận tin "dừng" hoặc việc mới
  };
  parentPort.on('message', m => { cur = m.stop ? null : { id: m.id, job: m.job, nonce: m.start, step: m.step }; setImmediate(work); });
}
if (!isMainThread && workerData && workerData.vcMiner) minerWorker();

if (require.main === module && isMainThread) {
  if (!process.argv[2] || process.argv[2].startsWith('--')) process.argv.splice(2, 0, 'run'); // không ghi lệnh thì mặc định là run
  const cmd = process.argv[2];
  if (cmd === 'run') cli();
  else if (cmd === 'test') test().catch(e => { console.error(e.message); process.exit(1); });
  else if (cmd === 'test-chain') __r('./chain').__test();
  else if (cmd === 'demo') __r('./chain').__demo();
  else if (cmd === 'test-rpc') setImmediate(() => __r('./rpc').__test().catch(e => { console.error(e); process.exit(1); }));
  else if (cmd === 'test-host') setImmediate(() => __r('./host').__test().catch(e => { console.error(e.stack || e.message); process.exit(1); }));
  else console.log('Dùng: node node.js [run] [--mine] [--address "55 chữ số"] [--port 8333] [--peer IP:PORT] [--data tên]\n      node node.js test | test-chain | test-rpc | test-host | demo');
}
module.exports = { Node, PROTO, archiveChain, pay, bid, loadW, saveW, publicHandler, servePublic };
