# Hướng dẫn cấu hình API Keys

Tạo `.env.local` từ file `.env.example` và điền các giá trị của môi trường tương ứng.

## Cấu hình hiện tại

Các biến môi trường sử dụng trong dự án:

```env
# Supabase Configuration
NEXT_PUBLIC_SUPABASE_URL=your-project-url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

# Gemini AI Configuration
GEMINI_API_KEY=your-gemini-api-key

# Public application origin (used for PayOS return/cancel URLs)
NEXT_PUBLIC_APP_URL=http://localhost:3000

# PayOS credentials (server-side only)
PAYOS_CLIENT_ID=your-payos-client-id
PAYOS_API_KEY=your-payos-api-key
PAYOS_CHECKSUM_KEY=your-payos-checksum-key
# Optional
PAYOS_PARTNER_CODE=your-payos-partner-code
```

## Cách lấy API Keys

### 1. Supabase Keys

1. Đăng nhập vào [Supabase Dashboard](https://supabase.com/dashboard)
2. Chọn project của bạn
3. Vào **Settings** > **API**
4. Copy các keys:
   - **Project URL**: `NEXT_PUBLIC_SUPABASE_URL`
   - **anon public**: `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - **service_role**: `SUPABASE_SERVICE_ROLE_KEY` (chỉ dùng server-side)

### 2. Gemini API Key

1. Đăng nhập vào [Google AI Studio](https://makersuite.google.com/app/apikey)
2. Click **Create API Key**
3. Copy API key generated
4. Paste vào `GEMINI_API_KEY`

**Lưu ý**: Gemini API Key có thể miễn phí với quota giới hạn.

## Cập nhật file .env.local

Thay thế các placeholder bằng keys thực tế:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key-here
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key-here
GEMINI_API_KEY=your-gemini-api-key-here
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

### PayOS Checkout

1. Create a PayOS channel for the target environment and obtain `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, and `PAYOS_CHECKSUM_KEY` from its credentials page.
2. Set those variables only in the server environment. Never prefix PayOS keys or `SUPABASE_SERVICE_ROLE_KEY` with `NEXT_PUBLIC_`.
3. Configure the channel webhook URL as `https://<your-app-host>/api/billing/payos/webhook`.
4. Apply the billing migrations to Supabase Staging before trying checkout. The checkout endpoint uses the plan catalog price and creates a PayOS payment link; client-supplied amounts are ignored.
5. Set `NEXT_PUBLIC_APP_URL` to the canonical app origin. Production requires HTTPS.
6. Confirm with PayOS how to run a non-settling test in your channel before any end-to-end payment. The project tests verify a signed SDK fixture locally, but do not make a payment or prove live checkout/webhook delivery.

The official `@payos/node` SDK reads credentials server-side. The PayOS checkout URL is returned to the authenticated browser; the API key, checksum key, and service-role key are never returned.

## Khởi động lại server

Sau khi cập nhật `.env.local`, khởi động lại development server:

```bash
# Stop server (Ctrl+C)
# Start lại
npm run dev
```

## Troubleshooting

### Lỗi "GEMINI_API_KEY is not configured"

1. Kiểm tra file `.env.local` có tồn tại trong root directory
2. Đảm bảo `GEMINI_API_KEY` đã được điền đúng giá trị
3. Khởi động lại server sau khi cập nhật file
4. Kiểm tra không có khoảng trắng thừa xung quanh key

### Lỗi "Supabase is not configured"

1. Kiểm tra `NEXT_PUBLIC_SUPABASE_URL` và `NEXT_PUBLIC_SUPABASE_ANON_KEY`
2. Đảm bảo URL format đúng: `https://xxx.supabase.co`
3. Kiểm tra keys không bị truncate

### AI features không hoạt động

Nếu không muốn sử dụng AI features, có thể:
- Để `GEMINI_API_KEY` trống
- Các tính năng AI sẽ hiển thị thông báo thân thiện thay vì crash
- Các tính năng khác của ứng dụng vẫn hoạt động bình thường

## Security Notes

- ⚠️ **KHÔNG** commit file `.env.local` vào git
- ⚠️ **KHÔNG** chia sẻ API keys với người khác
- ⚠️ **KHÔNG** sử dụng Service Role Key trong client-side code
- ✅ File `.env.local` đã được thêm vào `.gitignore` (nếu chưa, hãy thêm)

## Thêm vào .gitignore

Nếu chưa có, thêm dòng sau vào `.gitignore`:

```
.env.local
.env.*.local
```

## Test cấu hình

Sau khi cấu hình, test bằng cách:

1. Kiểm tra AI features không còn báo lỗi
2. Kiểm tra Supabase kết nối hoạt động
3. Test authentication flow
4. Test database operations

## File đã tạo/sửa

1. `.env.example` - Placeholder cho cấu hình môi trường
2. `API_KEY_SETUP_GUIDE.md` - Hướng dẫn cấu hình
