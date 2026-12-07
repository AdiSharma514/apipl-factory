# APIPL — Factory Production Monitoring & Dispatch Management System

Aditi Products (India) Private Limited · Corrugated box manufacturing · Automatic 5-ply corrugation plant

**Phase 1 (this release):** foundation. Secure login, role-based access enforced in PostgreSQL, user management, Customer / Product / Machine / Process / Operator / Shift / Unit masters, central audit logging, settings with an editable role-permission matrix, and a live dashboard built on master data.

**Phase 2:** Production Planning. Customer orders with multiple products and attachments, production jobs (split, duplicate, frozen specification), drag-and-drop route builder, machine allocation with database-enforced conflict prevention, machine planning board, production calendar (day/week/month, machine- or customer-wise), machine-wise Gantt chart, planning dashboard and a full planning change history.

Live machine monitoring, production entries, WIP, finished goods, dispatch and reports come next. They appear in the sidebar as disabled "Soon" items.

| | |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, shadcn/ui-pattern components on Radix |
| Backend | Supabase: PostgreSQL, Auth, Realtime (Storage reserved for Phase 2 dispatch documents) |
| Security | Row Level Security on every table · permission checks in SQL · escalation guard triggers · append-only audit |

## Quick start
```bash
cp .env.example .env.local   # Supabase URL, anon key, service-role key
npm install
npm run dev
```
Full setup (migrations, first Super Admin, Vercel, demo environment): **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**
Architecture, schema, permission model: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**

## Roles
| Role | Can do (default; Super Admin can change it in Settings) |
|---|---|
| Super Admin | Everything, including settings and the permission matrix |
| Manager / Admin | All masters, users (operational roles only), audit logs, view settings |
| Planning Data Entry | Customers and products (create/edit); view machines, processes, operators, shifts |
| Production Data Entry | View machines, processes, operators, shifts, products |
| Dispatch Data Entry | View customers, products, shifts, units |

## Project layout
```
supabase/migrations   7 ordered SQL migrations (schema, RLS, audit, reference data, planning)
supabase/seed.sql     DEMO data only (never pushed to production)
supabase/tests        RLS suite (64 checks), planning rules suite (90 checks), plain-Postgres shim
src/app               routes: login, dashboard, planning/*, masters/*, users, audit-logs, settings
src/components        ui primitives, layout, data table, generic master module
src/lib               supabase clients, session/permissions, master configs + validation
src/proxy.ts          session refresh + auth redirect (Next 16 "proxy")
```

## Adding a field to a master
1. Add a migration that alters the table.
2. Add the field to `src/lib/masters/configs.ts`: `fields`, `columns` (optional), `writable`, `schema`.
The form, validation, table, details view and audit trail pick it up automatically.
