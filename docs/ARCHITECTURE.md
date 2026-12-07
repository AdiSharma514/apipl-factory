# APIPL Factory Management System — Phase 1 Architecture

Aditi Products (India) Private Limited · Corrugated box manufacturing · Automatic 5-ply corrugation plant

Phase 1 covers the foundation: authentication, roles and permissions enforced in PostgreSQL (RLS), user management, all master data modules, audit logging, application shell and navigation. Production planning, live monitoring, WIP, FG, dispatch and reports are **not** built in this phase. They appear in the sidebar as disabled "Soon" items.

---

## 1. Project folder structure

```
apipl/
├── docs/
│   ├── ARCHITECTURE.md          ← this file
│   └── DEPLOYMENT.md            ← Supabase + Vercel setup, first super admin
├── supabase/
│   ├── config.toml              ← Supabase CLI config (local dev)
│   ├── migrations/
│   │   ├── 20261207000100_foundation.sql      extensions, enums, helpers, plants
│   │   ├── 20261207000200_access_control.sql  roles, permissions, profiles, auth hooks
│   │   ├── 20261207000300_masters.sql         units, customers, products, processes,
│   │   │                                      machines, operators, shifts, settings
│   │   ├── 20261207000400_audit.sql           audit_logs + generic audit trigger
│   │   ├── 20261207000500_rls.sql             all RLS policies + grants
│   │   └── 20261207000600_reference_data.sql  roles/permissions matrix, plant, units,
│   │                                          processes, initial machines (real config)
│   ├── seed.sql                 ← DEMO ONLY (customers/products/operators); run by
│   │                              `supabase db reset` locally, never pushed to prod
│   └── tests/
│       ├── rls_test.sql         ← 64 role-by-role RLS assertions
│       └── supabase_shim.sql    ← emulates Supabase auth for plain-Postgres CI
├── src/
│   ├── app/
│   │   ├── layout.tsx, globals.css
│   │   ├── login/               ← sign-in page + server action
│   │   ├── auth/actions.ts      ← sign-out server action
│   │   └── (app)/               ← authenticated shell (sidebar + topbar)
│   │       ├── layout.tsx
│   │       ├── dashboard/
│   │       ├── masters/{customers,products,machines,processes,operators,shifts,units}/
│   │       ├── users/
│   │       ├── audit-logs/
│   │       └── settings/        ← app settings + role/permission matrix
│   ├── components/
│   │   ├── ui/                  ← shadcn/ui primitives (button, input, dialog, table…)
│   │   ├── layout/              ← sidebar, topbar, mobile nav
│   │   ├── data-table/          ← reusable table w/ search, filters, sorting, paging
│   │   └── masters/             ← generic master list + form driven by config
│   ├── lib/
│   │   ├── supabase/{client,server,admin,middleware}.ts
│   │   ├── auth/session.ts      ← getSessionContext(), requirePermission()
│   │   ├── permissions.ts       ← permission code constants (mirrors DB seed)
│   │   ├── navigation.ts        ← sidebar definition
│   │   ├── masters/             ← per-module field config + zod schemas
│   │   └── utils.ts
│   ├── hooks/use-realtime-refresh.ts ← Supabase Realtime → refresh server data
│   └── proxy.ts                 ← Next 16 request proxy: session refresh + auth redirect
├── .env.example
└── package.json
```

---

## 2. Database schema and relationships

Conventions applied to every business table:

- `id uuid primary key default gen_random_uuid()`
- `created_at / updated_at timestamptz` (stored in UTC, displayed in Asia/Kolkata)
- `created_by / updated_by uuid → profiles.id`, filled by trigger from `auth.uid()` (cannot be spoofed by the client)
- `is_active boolean`: master records are **deactivated, not deleted**. No DELETE policy exists on master tables, so history stays intact.
- Quantities and dimensions use `numeric(p,s)`, not floats.
- Case-insensitive unique codes (`unique (lower(code))`) and trigram/btree indexes on searched columns.
- `plant_id` on plant-scoped tables (machines, operators, shifts, profiles, settings) for multi-plant expansion.

### Access control

| Table | Key columns | Notes |
|---|---|---|
| `plants` | code, name, address, is_active | One row now: P01 Main Plant |
| `roles` | code, name, description, is_system | super_admin, manager, planning_entry, production_entry, dispatch_entry |
| `permissions` | code, module, description | e.g. `customers.view`, `customers.manage`, `users.manage` |
| `role_permissions` | role_id → roles, permission_id → permissions | Editable matrix (Super Admin only) |
| `profiles` | id → auth.users, full_name, email, phone, role_id → roles, plant_id → plants, is_active | One row per login. Created automatically by trigger on `auth.users` insert, with **no role** (no access) until an admin assigns one |

### Masters (Phase 1)

| Table | Key columns | Relationships |
|---|---|---|
| `units` | code, name, unit_type (count/weight/length/area/volume) | — |
| `customers` | customer_code, customer_name, gst_number (validated format), billing_address, shipping_address, contact_person, mobile, email, payment_terms, is_active | — |
| `products` | product_code, product_name, customer_id?, length/width/height numeric(10,2), dimension_unit, ply (3/5/7), gsm_config, bf_config, board_spec, product_type (box/sheet/other), unit_id, remarks, is_active | customer_id → customers (optional), unit_id → units |
| `processes` | process_code, process_name, sequence_no, description, is_active | — |
| `machines` | plant_id, machine_code, machine_name, department, machine_type, process_id?, capacity numeric(12,2), capacity_unit_id?, capacity_basis (per_hour/per_shift/per_day), default_operator_id?, current_status (running/idle/breakdown/maintenance), status_changed_at, remarks, is_active | process_id → processes, capacity_unit_id → units, default_operator_id → operators |
| `shifts` | plant_id, shift_code, shift_name, start_time, end_time, is_active | Overnight shifts allowed (end < start) |
| `operators` | plant_id, employee_id, employee_name, department, designation, mobile, assigned_machine_id?, shift_id?, is_active | assigned_machine_id → machines, shift_id → shifts |
| `application_settings` | plant_id?, key, value jsonb, description | unique (plant_id, key) nulls not distinct |
| `audit_logs` | occurred_at, user_id, username, action (INSERT/UPDATE/DELETE), module, record_id, old_values jsonb, new_values jsonb, changed_fields text[] | Append-only |

Machines ↔ operators is intentionally two-directional and nullable: a machine has a *default* operator; an operator has an *assigned* machine. They can differ (relief operators).

### Phase 2 tables (designed for, not created yet)

The masters above already provide every foreign key these will need:

```
sales_orders ─< order_items >─ products
order_items ─< production_jobs ─< job_operations >─ processes
job_operations ─< machine_assignments >─ machines
machines ─< machine_status_logs           (current_status on machines becomes a cached value)
job_operations ─< production_entries >─ operators, shifts
machines ─< downtime_entries
job_operations ─< job_operation_transfers (WIP movement between processes)
job_operations ─< quality_checks
products ─< fg_transactions >─ fg_locations   (ledger; stock = sum of movements)
customers ─< dispatch_orders ─< dispatch_items >─ products
dispatch_orders ─< loading_entries >─ vehicles
dispatch_orders ─< dispatch_documents (Supabase Storage paths)
profiles ─< notifications
```

Each Phase 2 table will get the same conventions plus the generic audit trigger. Permissions for them (`planning.manage`, `production.entry`, `dispatch.entry`, etc.) are seeded now, so the role matrix doesn't change when Phase 2 ships.

---

## 3. Authentication and permission design

**Authentication:** Supabase Auth with email and password. Public sign-up is **disabled**; only Super Admin or Manager create accounts from User Management. That calls the Auth Admin API on the server with the service-role key, which never reaches the browser. Sessions use HTTP-only cookies via `@supabase/ssr`. `src/proxy.ts` refreshes the session on every request and redirects anonymous users to `/login`.

**Authorisation lives in the database:**

```
auth.uid() → profiles(role_id, plant_id, is_active) → role_permissions → permissions.code
```

- `public.has_permission(code text) → boolean`: `SECURITY DEFINER`, `STABLE`. Returns false for inactive or role-less users and true for every code for `super_admin`.
- Every RLS policy calls `has_permission(...)`. Reads need `<module>.view` and inserts/updates need `<module>.manage`. Plant-scoped tables also require `plant_id = current_plant_id()` (Super Admin sees all plants).
- **No DELETE policies** on masters (deactivate instead). `audit_logs` has a SELECT policy only, and a trigger also raises an exception on any UPDATE/DELETE/TRUNCATE, even from the table owner.
- **Privilege-escalation guard** (trigger on `profiles`):
  - Only users with `users.manage` can change role, plant or active status.
  - Nobody can change their own role or deactivate themselves.
  - A Manager cannot grant `super_admin`/`manager`, or edit a Super Admin's or another Manager's profile.
  - Only Super Admin can edit `roles` / `role_permissions` / `settings.manage`.
- The frontend reads the same permission list once per request (`get_my_permissions()` RPC). It uses it to hide navigation and buttons and to block pages server-side. That is convenience only: the database is the gatekeeper.

### Default role matrix (editable by Super Admin in Settings)

| Permission | Super Admin | Manager | Planning | Production | Dispatch |
|---|:-:|:-:|:-:|:-:|:-:|
| dashboard.view | ✓ | ✓ | ✓ | ✓ | ✓ |
| customers.view / manage | ✓/✓ | ✓/✓ | ✓/✓ | – | ✓/– |
| products.view / manage | ✓/✓ | ✓/✓ | ✓/✓ | ✓/– | ✓/– |
| machines.view / manage | ✓/✓ | ✓/✓ | ✓/– | ✓/– | – |
| processes.view / manage | ✓/✓ | ✓/✓ | ✓/– | ✓/– | – |
| operators.view / manage | ✓/✓ | ✓/✓ | ✓/– | ✓/– | – |
| shifts.view / manage | ✓/✓ | ✓/✓ | ✓/– | ✓/– | ✓/– |
| units.view / manage | ✓/✓ | ✓/✓ | ✓/– | ✓/– | ✓/– |
| users.view / manage | ✓/✓ | ✓/✓ (operational roles only) | – | – | – |
| audit.view | ✓ | ✓ | – | – | – |
| settings.view / manage | ✓/✓ | ✓/– | – | – | – |
| Phase 2: orders, planning, machine_allocation, production, wip, fg, dispatch, reports | seeded to match the brief | | | | |

### Audit logging

A single generic trigger function `app_private.log_change()` is attached `AFTER INSERT OR UPDATE OR DELETE` to every master table and to `profiles`, `roles` and `role_permissions`. It records the user ID, username (snapshot), action, module, record ID, full old and new JSON, the list of changed fields, and a timestamp. Admin password resets are logged through `log_user_admin_event()`. The trigger runs `SECURITY DEFINER`, so users can't skip it, and it runs in the same transaction as the change, so a rolled-back change leaves no log row.

---

## 4. Implementation sequence

1. Migrations: helpers → access control → masters → audit → RLS → reference data
2. RLS test suite run on Postgres (each role: allowed and denied reads/writes, escalation attempts, audit immutability)
3. Next.js shell: Supabase SSR clients, proxy, login/logout, permission context
4. Layout: navy sidebar (collapsible, mobile drawer), topbar, design tokens
5. User Management (create user, assign role/plant, activate/deactivate, reset password)
6. Generic master module (searchable, filterable, sortable table + validated form) → Customers, Products, Machines, Processes, Operators, Shifts, Units
7. Audit log viewer (filters by module/user/action/date, diff view)
8. Settings (company info, role-permission matrix)
9. Dashboard (live counts and machine status board from real master data, recent activity)
10. Typecheck, production build, responsive check


---

# Phase 2 — Production Planning & Job Management

Migration `20261207000700_planning.sql` (tests: `supabase/tests/planning_test.sql`, 90 checks).

## New tables

| Table | Purpose | Key rules (enforced in the database) |
|---|---|---|
| `sales_orders` | Customer PO header. Number `SO-<FY>-0001` generated per Indian financial year | Draft → Confirmed / Cancelled are manual (`orders.approve`); In Production / Partially Completed / Completed follow the jobs automatically. One open order per customer + PO number. Customer is fixed once confirmed |
| `order_items` | Products on an order, each with a **specification snapshot** (dims, ply, GSM, BF, board spec) copied from the Product Master and editable per PO | Quantity cannot drop below what is already in jobs; items with jobs cannot be removed |
| `production_jobs` | Executable job against one order item. Number `JOB-<FY>-0001`. `specification` jsonb is frozen at creation | Σ non-cancelled jobs ≤ ordered qty unless a manager approves an exception (reason + approver stored). Only confirmed orders. Identity/snapshot immutable |
| `job_operations` | The job's route: one row per process step, ordered by `operation_sequence`; `input_source` = previous operation (WIP) / independent / stock | Completed operations immutable; started/completed cannot be removed or moved; a WIP-dependent step can only become *Ready* when the previous step has accepted quantity |
| `machine_assignments` | Schedule: operation → machine (+ operator) for a time window | Active machine, same plant. **No overlapping bookings per machine** (PostgreSQL exclusion constraint) unless a manager allows it with a reason. One active assignment per operation. Reassignment keeps the old row as `reassigned` history |
| `planning_change_logs` | Append-only business history: previous value, new value, reason, user, time | Immutable (same protection as audit logs) |
| `document_attachments` | PO copies, drawings, specs in private Storage bucket `planning-documents` | Upload rights follow `orders.manage` / `planning.manage` |

Read models (permission- and plant-filtered views): `v_sales_orders`, `v_order_items` (ordered / in jobs / remaining), `v_production_jobs` (planned vs accepted, pending, delayed/overdue flags, route summary), `v_job_operations`, `v_schedule` (calendar/Gantt rows with conflict and out-of-sequence flags). Balances are always calculated, never stored.

## Write path

All planning writes go through SECURITY DEFINER command functions that check permissions, validate, write in one transaction and log the change: `save_sales_order`, `set_order_status`, `create_production_jobs` (split / duplicate), `update_production_job`, `set_job_status`, `save_job_route`, `assign_operation`, `reschedule_assignment`, `reassign_operation`, `unassign_operation`. API roles have no direct INSERT/UPDATE/DELETE on planning tables.

## Permissions added

| | Super Admin | Manager | Planning | Production | Dispatch |
|---|:-:|:-:|:-:|:-:|:-:|
| orders.view / manage | ✓/✓ | ✓/✓ | ✓/✓ | – | ✓/– |
| **orders.approve** (confirm/cancel, quantity exception) | ✓ | ✓ | – | – | – |
| planning.view / manage (jobs, routes) | ✓/✓ | ✓/✓ | ✓/✓ | ✓/– | ✓/– |
| machine_allocation.manage (assign, reschedule) | ✓ | ✓ | grant if authorised | – | – |
| **planning.approve** (route change after planning, reassignment, overlaps, cancel/un-plan job) | ✓ | ✓ | – | – | – |

## Job lifecycle (Phase 2)

Draft → Ready for Planning (needs ≥1 operation) → Planned (every mandatory operation has a machine) · On Hold ⇄ resume · Cancelled (manager, reason). Partially Started / In Production / Completed are set by production entries in Phase 3; Phase 2 never marks a machine Running and never creates production entries.


---

# Corrugation Line Plans (planning sheet import)

Migration `20261207000800_corrugation_plans.sql` · tests `supabase/tests/corrugation_test.sql` (20 checks, run on the real 20.07.2026 sheet).

- **Import:** `src/lib/corrugation/parse-pdf.ts` (PDF from Google Sheets, read by text position anchored on the header row) and `parse-xlsx.ts` (Excel download, read by header labels) both feed `grid.ts`, which recognises items, extra sizes, descriptions and the paper block (GSM, BF, paper type, weights, sheet-liner, trim).
- **Calculations** (`calc.ts`) reproduce the sheet: layer weight = reel × cut length × cuts × GSM × take-up; sheet liner uses deckle × ups; board GSM = Σ GSM × take-up; burst = Σ liner GSM·BF + ½ Σ flute GSM·BF; box weight = deckle × cut × board GSM. Take-up 1.45 / 1.55 and glue flap 35 mm are settings (`corrugation.*`). Differences between the sheet and the calculation are highlighted.
- **Tables:** `corrugation_plans` (CP-<FY>-0001, date, source file in Storage), `corrugation_plan_items` (item, ply, reel, 5 layers, sheet values, customer decision, PO), `corrugation_plan_sizes` (size, scorer, sheet, qty, cuts, ups, description, product/job decision, created links).
- **Apply** (`apply_corrugation_plan`, one transaction, needs planning.manage + orders.manage + orders.approve): creates missing customers and products (GSM/BF/board spec from the sheet), creates or extends confirmed orders grouped by customer + PO, creates one job per size with a Corrugation step (sheet, ups, reel, cuts as instructions) and optionally books them back-to-back on the corrugator at a given run rate and changeover.


---

# Product types and custom sheets (migration 9)

- `product_type`: **box, tray, top, bottom, sheet, other**. Boxes, trays, tops and bottoms are repeat items kept in the Product Master.
- **Custom sheets:** an order line can have `item_type = 'sheet'` and **no product**. Its size (length × width), ply, GSM, BF and board spec are stored on the order line and frozen in the job specification. A check constraint allows a missing product only for sheets. Repeat sheets may still be kept as products (type "Sheet (repeat)").
- **Corrugation plans:** each size line has a type (guessed: no height → sheet; TRAY / TOP / BOTTOM in the name; otherwise box; editable in review). Applying a plan creates products only for non-sheet lines; sheet lines become custom sheet order lines.
- **Routes for sheets:** a sheet job can end after Corrugation → Finished Goods (direct dispatch) or continue through Printing, Die Cutting, Stitching or Folder Gluing (new process `FGL`). Route-builder templates cover these.
