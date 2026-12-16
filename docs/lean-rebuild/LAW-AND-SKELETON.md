# CPL gọn: bộ luật và khung xương

Tài liệu này là hợp đồng để dựng lại **toàn bộ chức năng đang có** của Community Project Lab. Nguồn đối chiếu là app hiện tại (`src/app/dashboard/**`, `src/lib/rbac.ts`, `src/lib/billing/entitlement.ts`, `supabase/0052_saas_billing.sql`).

Giữ nguyên sản phẩm: cộng đồng, problem, thảo luận, pitch, workspace, phân tích chuyên gia, mentoring, thông báo, admin, thanh toán PayOS, hạn mức AI và dung lượng. Thay bộ bảy vai trò toàn cục và hơn một trăm chuỗi permission bằng **một hàm `allow`**.

Stack giữ nguyên: Next.js 16 App Router, TypeScript, Supabase (Auth, Postgres, Storage, Realtime), PayOS, Tailwind, shadcn/ui.

---

## 1. Bộ luật

### 1.1 Ba câu hỏi, theo thứ tự

Mọi thao tác ghi, và mọi thao tác đọc dữ liệu không công khai, trả lời đủ ba câu. Thiếu một câu thì từ chối.

1. **Vai trò trong phạm vi** có đủ mức cho thao tác này không.
2. **Gói của tổ chức trả tiền** có tính năng này, và còn hạn mức không.
3. **Tài liệu hoặc bản ghi** có thuộc phạm vi đó, hoặc được chia sẻ đúng cách không.

Giao diện chỉ ẩn nút. Server action và RLS quyết định. Hai lớp dùng cùng bảng thao tác ở mục 1.6.

### 1.2 Phạm vi

| Phạm vi | Là gì trong CPL hiện tại | Vai trò |
|---|---|---|
| Nền tảng | Admin, cấu hình, user, recommended tools, audit | `platform_admin` là một cờ trên profile, đứng ngoài vai trò sản phẩm |
| Tổ chức trả tiền | `billing_organizations`: `personal` hoặc `team` | `owner`, `member` |
| Cộng đồng | `groups` | `owner`, `member`, `viewer` |
| Dự án | project / workspace | `owner`, `member`, `viewer` |
| Tài liệu | knowledge + file, hiện mới có hạn mức `storage_mb` | không có vai trò riêng; dùng độ nhìn thấy ở mục 1.5 |

Mức vai trò: `viewer` < `member` < `owner`. Owner của phạm vi làm được mọi thao tác của member và viewer trong phạm vi đó.

Mỗi user có đúng một tổ chức `personal`, gói `free`, `plus` hoặc `pro`. Tổ chức `team` dùng gói `team`, gắn với một cộng đồng qua `group_id`.

### 1.3 Vai trò thay cho RBAC cũ

| CPL hiện tại | Luật mới |
|---|---|
| Guest | Chưa vào cộng đồng. Đọc cộng đồng công khai. Tổ chức personal gói free |
| Member, Builder | `member` của cộng đồng |
| Leader của group hoặc project | `owner` của phạm vi đó |
| Expert | `member` cộng đồng, được owner gán nhiệm vụ `reviewer` |
| Mentor | `member` cộng đồng, được owner gán nhiệm vụ `mentor` |
| Admin hệ thống | `platform_admin = true` |
| Billing `owner` và `admin` | Chỉ `owner` tổ chức trả tiền được mua gói, hủy đơn, thêm ghế |

Nhiệm vụ chỉ có hai nhãn, owner cộng đồng gán cho member: `reviewer`, `mentor`. Owner cộng đồng có cả hai nhiệm vụ. Viewer không nhận nhiệm vụ. Nhãn không tạo vai trò thứ tư và không cộng dồn thành ma trận quyền.

### 1.4 Gói và hạn mức

Giữ catalog đang chạy.

| Gói | Giá | Ghế | Dự án active | AI pitch / insights / workflow mỗi kỳ | Storage | Tính năng |
|---|---|---|---|---|---|---|
| free | 0 | 1 | 3 | 5 / 10 / 0 | 500 MB | community, basic_projects, public_knowledge, basic_tasks, ai_pitch, ai_insights |
| plus | 79.000₫ | 1 | 10 | 100 / 200 / 20 | 10 GB | thêm advanced_projects, personal_knowledge, reports, ai_workflow |
| pro | 149.000₫ | 1 | 50 | 500 / 1000 / 100 | 50 GB | thêm many_projects, advanced_reports |
| team | 499.000₫ | 10 | 10 | 100 / 200 / 20 | 10 GB | community, team_projects, shared_knowledge, member_management, organization_reports, ba loại AI |

Luật gói:

- Personal chỉ mua `plus` hoặc `pro`. Team chỉ mua `team`. `free` không đi qua PayOS.
- Chỉ owner tổ chức trả tiền tạo đơn và hủy đơn.
- Webhook PayOS đã xác chữ ký mới kích hoạt gói. Trang quay về từ PayOS chỉ hiển thị trạng thái đơn.
- Đơn tạo lại cùng tổ chức, cùng người, cùng gói, khi đơn cũ còn chờ thì trả checkout hiện có.
- Hết hạn personal: coi như `free`, trạng thái `expired`.
- Hết hạn team: AI pitch, insights, workflow và dự án active về 0; ghế giữ 10; trạng thái `expired`.
- Một lần gọi AI trừ một suất của loại đó (`pitch`, `insights`, `workflow`) trên tổ chức đang chịu phí. Giữ trước bằng khóa idempotency, gọi xong thì `success` hoặc `failed`. Lỗi nhà cung cấp trả suất.
- Dự án active = dự án chưa archive, gắn tổ chức chịu phí. Vượt hạn mức thì không tạo thêm.
- Ghế team đếm `billing_org_members`. Đủ ghế thì không thêm người.

Tổ chức chịu phí:

- Việc trong cộng đồng đã gắn team org: trừ team org.
- Việc còn lại, gồm bản nháp cá nhân và cộng đồng chưa gắn team: trừ personal org của người thực hiện.

### 1.5 Tài liệu và độ nhìn thấy

Bốn mức. Gói quyết định mức nào được tạo.

| Mức | Ai đọc | Ai sửa | Gói tối thiểu |
|---|---|---|---|
| `private` | Chủ tài liệu | Chủ tài liệu | plus (`personal_knowledge`) |
| `community` | Mọi vai trò của cộng đồng; cộng đồng công khai thì khách cũng đọc | Member trở lên, và chỉ bản của mình trừ owner cộng đồng | free nếu cộng đồng dùng `public_knowledge`; team dùng `shared_knowledge` |
| `project` | Mọi vai trò của dự án | Member dự án, bản của mình; owner dự án sửa mọi bản trong dự án | theo tính năng dự án của gói (`basic_projects` hoặc `team_projects`) |
| `link` | Người có token, chỉ đọc | Không ai qua link | cùng gói với mức gốc của tài liệu |

Luật lưu trữ:

- Mọi byte nằm trong `storage_usage` của tổ chức chịu phí.
- Upload khi `used_bytes + size <= storage_mb * 1024 * 1024`.
- Xóa tài liệu giảm `used_bytes`.
- Link không làm tăng quyền sửa, không cho gọi AI trên nội dung đó nếu người xem không qua được câu 1 và câu 2.
- Avatar và logo recommended tools là file hệ thống, không tính vào hạn mức khách hàng. Chỉ `platform_admin` đổi logo công cụ.

### 1.6 Bảng thao tác

`min` là mức vai trò thấp nhất. `own` nghĩa là member chỉ tác động bản của mình; owner phạm vi tác động mọi bản trong phạm vi. `duty` để trống nghĩa là không cần nhãn. `feature` và `meter` để trống nghĩa là không hỏi gói ngoài việc đăng nhập.

#### Nền tảng

| Thao tác | min | feature |
|---|---|---|
| users.view, users.edit, users.delete, users.status.change | platform_admin | |
| settings.view, settings.edit, settings.ai, settings.workflow, settings.notification, settings.security | platform_admin | |
| audit.view | platform_admin | |
| tools.manage | platform_admin | |
| profile.edit.own | user đã đăng nhập | |

#### Cộng đồng

| Thao tác | min | own | feature |
|---|---|---|---|
| community.view công khai | khách | | community |
| community.view riêng tư | viewer | | community |
| community.create | user | | community, còn ghế nếu gắn team |
| community.update, community.archive | owner | | community |
| community.join công khai | user | | community |
| community.join riêng tư | user tạo request | | community |
| join.review | owner | | member_management trên team; personal thì owner cộng đồng vẫn duyệt |
| member.add, member.remove, member.role, duty.grant | owner | | member_management nếu là team org |

`viewer` vào được cộng đồng công khai. Cộng đồng riêng tư: viewer là người được owner mời để đọc.

#### Problem, thảo luận, vote

| Thao tác | min | own |
|---|---|---|
| problem.view, comment.view | viewer, hoặc khách nếu cộng đồng công khai | |
| problem.create, comment.create, vote.create | member | |
| problem.update, problem.delete | member | own |
| discussion.ai_summary | member | meter `insights` |

#### Pitch

Trạng thái: `draft → submitted → under_review → revision_required → submitted`, và `under_review → approved | rejected`, `approved → converted`.

| Thao tác | min | own | duty | feature | meter |
|---|---|---|---|---|---|
| pitch.view | viewer | | | basic_projects hoặc team_projects | |
| pitch.create, pitch.update, pitch.delete, pitch.submit | member | own | | basic_projects hoặc team_projects | |
| pitch.ai | member | own | | ai_pitch | pitch |
| pitch.feedback, pitch.start_review | member | | reviewer | basic_projects hoặc team_projects | |
| pitch.approve, pitch.reject, pitch.request_revision | owner cộng đồng | | | basic_projects hoặc team_projects | |
| pitch.convert | owner cộng đồng | | | còn `active_projects` | |

`converted` khóa sửa nội dung pitch. Sửa sau revision chỉ khi đang `draft` hoặc `revision_required`.

#### Workspace

| Thao tác | min | own | feature |
|---|---|---|---|
| project.view, task.view, milestone.view, activity.view, metrics.view | viewer | | basic_projects, advanced_projects, many_projects, hoặc team_projects |
| project.create | member cộng đồng | | còn active_projects; advanced_projects khi dùng kanban, milestone, metrics vượt basic |
| project.update, project.archive, project.delete | owner dự án | | cùng hàng trên |
| member.manage của dự án | owner dự án | | |
| task.create, task.status, milestone.create | member | | basic_tasks hoặc team_projects |
| task.update, task.delete, milestone.update, milestone.delete | member | own | basic_tasks hoặc team_projects |
| task.assign | member | | basic_tasks hoặc team_projects |
| workflow.generate | member | | ai_workflow | meter workflow |
| report.generate | member | | reports hoặc advanced_reports hoặc organization_reports | meter insights |

`basic_projects` gồm danh sách việc và trạng thái. Kanban, milestone, metrics, activity nằm ở `advanced_projects`, `many_projects`, `team_projects`, hoặc `organization_reports` với metrics tổ chức.

#### Phân tích chuyên gia

| Thao tác | min | own | duty |
|---|---|---|---|
| analysis.view, scorecard.view | viewer | | |
| analysis.create, analysis.update, analysis.delete, scorecard.create, scorecard.update | member | own | reviewer |
| analysis.publish | owner cộng đồng | | |

#### Mentoring

| Thao tác | min | duty |
|---|---|---|
| mentor.directory.view | viewer | |
| mentor.profile.edit | member | mentor, và chỉ hồ sơ của mình |
| mentorship.request | member | |
| request.view.own | member | người gửi hoặc mentor được gán |
| request.accept, request.decline | member | mentor |
| session.create, session.edit, progress.create, progress.edit | member | mentor của cặp đó |
| session.view, progress.view, feedback.create, message.create | member của cặp | |

Owner cộng đồng xem mọi cặp trong cộng đồng của mình.

#### Thông báo

User chỉ đọc và đánh dấu thông báo của mình. Tạo thông báo là việc của server sau một thao tác đã `allow`. Loại giữ nguyên: task_assigned, task_completed, member_added, project_updated, pitch_approved, pitch_rejected, pitch_revision_requested, mention, ai_insight, general.

#### Billing

| Thao tác | min |
|---|---|
| billing.view | member của tổ chức trả tiền |
| plan.purchase, order.cancel | owner |

### 1.7 Hàm duy nhất

```ts
type Role = "viewer" | "member" | "owner";

type Decision =
  | { ok: true }
  | { ok: false; reason: "auth" | "role" | "duty" | "owner" | "plan" | "quota" | "visibility" };

function allow(input: {
  user: UserContext | null;
  action: ActionId;
  resource: ResourceRef;
  billing: EntitlementContext;
}): Decision
```

`UserContext` mang: id, `platformAdmin`, vai trò ở cộng đồng và dự án liên quan, nhiệm vụ trên cộng đồng đó, danh sách cặp mentoring của user.

`ResourceRef` mang: kind, id, ownerId, communityId, projectId, billingOrganizationId, visibility, linkToken khớp hay không.

Thứ tự trong hàm: auth → platform_admin nếu thao tác thuộc nền tảng → mức vai trò → own → duty → feature của gói → hạn mức → độ nhìn thấy tài liệu.

RLS Postgres kiểm tra cùng điều kiện cho select, insert, update, delete. Policy gọi một SQL function `app_allow(action, resource_id)` để không viết lại luật trong từng bảng.

---

## 2. Khung xương

Dựng trong repo hiện tại, thay `src/lib/rbac.ts` và các kiểm tra rải ở page. Chưa xóa màn hình. Mỗi module dưới đây là một thư mục, mỗi hàm là server action hoặc RPC mà UI hiện tại sẽ gọi.

```
src/domain/
  law/
    actions.ts        ActionId, bảng mục 1.6
    allow.ts          allow()
    allow.sql         app_allow
  identity/
    profile.ts        getProfile, updateProfile
    admin-users.ts    listUsers, setStatus, setPlatformAdmin
  billing/
    context.ts        getEntitlementContext, personal org
    quota.ts          reserveAI, completeAI, assertStorage, assertActiveProject, assertSeat
    payos.ts          createOrder, cancelOrder, webhook
    plans.ts          catalog free plus pro team
  communities/
    community.ts      create, update, archive, list, join, reviewJoin
    members.ts        add, remove, setRole, setDuty
  problems/
    problem.ts        create, update, delete, list, vote
    discussion.ts     comment, aiSummary
  pitches/
    pitch.ts          save, submit, aiAnalyze
    review.ts         feedback, startReview, approve, reject, requestRevision, convert
  projects/
    project.ts        create, update, archive, metrics, activity
    tasks.ts          crud, assign, status, kanban columns
    milestones.ts
    workflow.ts       generateWorkflow
    reports.ts        generateReport
  documents/
    document.ts       create, upload, list, read, delete, createLink, revokeLink
  analysis/
    analysis.ts       crud, publish, scorecard
  mentoring/
    directory.ts
    requests.ts
    sessions.ts
    progress.ts
    messages.ts
  notifications/
    notify.ts         tạo sau khi allow thành công
  admin/
    settings.ts
    tools.ts
    audit.ts
```

UI giữ route hiện có. Route chỉ gọi domain, không tự so sánh role.

| Route hiện tại | Module |
|---|---|
| `/`, `/login`, `/signup`, `/dashboard`, `/dashboard/profile`, `/settings/profile` | identity |
| `/dashboard/billing`, `/dashboard/billing/result`, `/api/billing/**` | billing |
| `/dashboard/groups/**` | communities |
| `/dashboard/problems/**`, discussion trong group | problems |
| `/dashboard/pitch/**`, pitches trong group | pitches |
| `/dashboard/workspace/**`, `/dashboard/projects/**` | projects |
| `/dashboard/insights/**` | problems.discussion aiSummary, projects.reports, projects.workflow |
| `/dashboard/expert-analysis/**` | analysis |
| `/dashboard/mentoring/**` | mentoring |
| `/dashboard/team/**` | communities.members và projects.members |
| `/dashboard/notifications` | notifications |
| `/dashboard/archive`, archive của group | cờ archive trên community và project |
| `/dashboard/admin/**`, `/dashboard/settings/**`, `/dashboard/users/**` | admin, chặn bằng platform_admin |
| `/dashboard/validation` | đọc allow() cho user hiện tại, phục vụ kiểm thử luật |

### 2.1 Bảng dữ liệu

Giữ bảng nghiệp vụ đang dùng. Thêm và siết các cột sau.

| Bảng | Cột luật |
|---|---|
| profiles | `platform_admin boolean` |
| billing_organizations | giữ type personal \| team, owner_id, group_id |
| billing_org_members | role chỉ còn owner \| member |
| subscriptions, plan_catalog, payos_orders, storage_usage, ai usage | giữ như `0052` và `0053` |
| group_members | role owner \| member \| viewer, duties text[] |
| project_members | role owner \| member \| viewer |
| documents | id, billing_organization_id, community_id, project_id, owner_id, visibility, bytes, storage_path |
| document_links | document_id, token_hash, revoked_at |

Pitch, problem, task, milestone, analysis, mentorship giữ trạng thái nghiệp vụ hiện có. Chúng nhận `owner_id` và `community_id` để `allow` xét `own` và phạm vi.

### 2.2 Hợp đồng từng module

Chữ ký là bề mặt để code. Phần thân chỉ gọi `allow` rồi ghi dữ liệu.

```ts
// identity
getProfile(userId): Profile
updateProfile(actor, patch): Profile          // profile.edit.own
listUsers(actor): UserRow[]                   // platform_admin
setPlatformAdmin(actor, userId, value): void

// billing
getBillingContext(actor, organizationId?): EntitlementContext
createPayOSOrder(actor, organizationId, planId): Checkout
cancelPayOSOrder(actor, orderCode): void
applyPayOSWebhook(verifiedEvent): void        // không nhận actor người dùng
reserveAI(organizationId, kind, idempotencyKey): Reservation
completeAI(organizationId, kind, idempotencyKey, status): void

// communities
createCommunity(actor, input): Community
updateCommunity(actor, id, patch): Community
archiveCommunity(actor, id): void
requestJoin(actor, id, message): JoinRequest
reviewJoin(actor, requestId, decision): void
setMemberRole(actor, communityId, userId, role): void
setDuties(actor, communityId, userId, duties): void

// problems
createProblem(actor, communityId, input): Problem
updateProblem(actor, id, patch): Problem
deleteProblem(actor, id): void
voteProblem(actor, id): void
addComment(actor, problemId, body): Comment
summarizeDiscussion(actor, problemId): Summary

// pitches
savePitch(actor, input): Pitch
submitPitch(actor, id): Pitch
analyzePitch(actor, id): Analysis
reviewPitch(actor, id, event): Pitch
convertPitch(actor, id): Project

// projects
createProject(actor, communityId, input): Project
updateProject(actor, id, patch): Project
archiveProject(actor, id): void
createTask(actor, projectId, input): Task
updateTask(actor, id, patch): Task
assignTask(actor, id, userId): Task
setTaskStatus(actor, id, status): Task
createMilestone(actor, projectId, input): Milestone
generateWorkflow(actor, projectId): Workflow
generateReport(actor, projectId): Report

// documents
createDocument(actor, input, bytes): Document
listDocuments(actor, scope): Document[]
readDocument(actor, id, linkToken?): Document
deleteDocument(actor, id): void
createDocumentLink(actor, id): { token: string }
revokeDocumentLink(actor, id): void

// analysis
createAnalysis(actor, target, input): ExpertAnalysis
updateAnalysis(actor, id, patch): ExpertAnalysis
publishAnalysis(actor, id): ExpertAnalysis
saveScorecard(actor, analysisId, scores): Scorecard

// mentoring
upsertMentorProfile(actor, communityId, input): MentorProfile
requestMentorship(actor, mentorId, message): Request
decideRequest(actor, requestId, decision): Request
createSession(actor, mentorshipId, input): Session
updateProgress(actor, mentorshipId, input): Progress
postMentoringMessage(actor, mentorshipId, body): Message

// notifications
listNotifications(actor): Notification[]
markRead(actor, id): void

// admin
updateSystemSettings(actor, patch): Settings
upsertRecommendedTool(actor, input): Tool
listAudit(actor, filter): AuditEvent[]
```

Mỗi hàm ghi một dòng audit khi thao tác đổi dữ liệu: actor, action, resource, billing organization, kết quả allow.

### 2.3 Việc Composer làm, từng lát

Một phiên một lát. Lát sau chỉ bắt đầu khi lát trước từ chối đúng người và cho đúng người.

1. `law` + bảng SQL `app_allow` + test từ chối viewer khi tạo problem, member khi duyệt pitch, hết hạn mức AI, upload vượt storage.
2. `identity` và `billing`, gồm PayOS: webhook kích hoạt gói, trang result không kích hoạt.
3. `communities` và ánh xạ leader cũ sang owner.
4. `problems` và discussion.
5. `pitches` đúng máy trạng thái.
6. `projects`: task, kanban, milestone, metrics, workflow, report.
7. `documents`: bốn mức nhìn thấy và hạn mức byte.
8. `analysis` và `mentoring`.
9. `notifications`, archive, admin.
10. Gắn route hiện tại sang domain. Xóa nhánh so sánh `Role.Expert`, `Role.Leader`, `Role.Admin` trong UI.

Demo giữ hai tài khoản: một viewer, một owner cộng đồng. Mật khẩu demo không đưa vào luật.

### 2.4 Ngoài phạm vi của bản dựng lại

Không thêm vai trò tùy chỉnh. Không thêm permission string mới. Không nhân đôi luật trong component. Không kích hoạt gói từ query string của trang thanh toán. Không tính avatar vào `storage_mb`.
