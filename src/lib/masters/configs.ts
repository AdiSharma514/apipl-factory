import { z } from "zod";
import { P } from "@/lib/permissions";
import {
  code,
  opt,
  optEmail,
  optGst,
  optMobile,
  optNumber,
  optUuid,
  req,
  time,
  type MasterConfig,
} from "./types";

const machineStatusOptions = [
  { value: "idle", label: "Idle" },
  { value: "running", label: "Running" },
  { value: "breakdown", label: "Breakdown" },
  { value: "maintenance", label: "Maintenance" },
  { value: "planned", label: "Planned" },
  { value: "changeover", label: "Changeover" },
  { value: "stopped", label: "Stopped" },
];

// -----------------------------------------------------------------------------
// Customers
// -----------------------------------------------------------------------------
const customers: MasterConfig = {
  key: "customers",
  table: "customers",
  title: "Customers",
  singular: "Customer",
  description: "Customer accounts, GST details and delivery addresses.",
  viewPermission: P.customersView,
  managePermission: P.customersManage,
  select: "*",
  orderBy: { column: "customer_name" },
  codeField: "customer_code",
  nameField: "customer_name",
  searchPaths: ["customer_code", "customer_name", "gst_number", "contact_person", "mobile", "email"],
  fields: [
    { name: "customer_code", label: "Customer Code", type: "code", required: true, placeholder: "e.g. CUST-001", section: "Identification" },
    { name: "customer_name", label: "Customer Name", type: "text", required: true, span: 2 },
    { name: "gst_number", label: "GST Number", type: "code", placeholder: "27ABCDE1234F1Z5", help: "15-character GSTIN" },
    { name: "payment_terms", label: "Payment Terms", type: "text", placeholder: "e.g. 30 days" },
    { name: "contact_person", label: "Contact Person", type: "text", section: "Contact" },
    { name: "mobile", label: "Mobile Number", type: "tel", placeholder: "98XXXXXXXX" },
    { name: "email", label: "Email", type: "email" },
    { name: "billing_address", label: "Billing Address", type: "textarea", span: 3, section: "Addresses" },
    { name: "shipping_address", label: "Shipping Address", type: "textarea", span: 3 },
  ],
  columns: [
    { key: "customer_code", label: "Code", kind: "code", sortable: true },
    { key: "customer_name", label: "Customer", sortable: true },
    { key: "gst_number", label: "GST Number", kind: "code", hideOnMobile: true },
    { key: "contact_person", label: "Contact", hideOnMobile: true },
    { key: "mobile", label: "Mobile", hideOnMobile: true },
    { key: "payment_terms", label: "Terms", hideOnMobile: true, sortable: true },
    { key: "is_active", label: "Status", kind: "active", sortable: true },
  ],
  filters: [],
  writable: ["customer_code", "customer_name", "gst_number", "billing_address", "shipping_address", "contact_person", "mobile", "email", "payment_terms"],
  schema: z.object({
    customer_code: code("Customer code", 20),
    customer_name: req("Customer name"),
    gst_number: optGst(),
    billing_address: opt("Billing address", 1000),
    shipping_address: opt("Shipping address", 1000),
    contact_person: opt("Contact person", 120),
    mobile: optMobile(),
    email: optEmail(),
    payment_terms: opt("Payment terms", 120),
  }),
};

// -----------------------------------------------------------------------------
// Products
// -----------------------------------------------------------------------------
const productTypeOptions = [
  { value: "box", label: "Box" },
  { value: "tray", label: "Tray" },
  { value: "top", label: "Top" },
  { value: "bottom", label: "Bottom" },
  { value: "sheet", label: "Sheet (repeat)" },
  { value: "other", label: "Other" },
];
const plyOptions = [
  { value: "3", label: "3 Ply" },
  { value: "5", label: "5 Ply" },
  { value: "7", label: "7 Ply" },
];

const products: MasterConfig = {
  key: "products",
  table: "products",
  title: "Products",
  singular: "Product",
  description: "Repeat items — boxes, trays, tops, bottoms (and regular sheets): size, ply, GSM/BF build-up and board spec. One-off sheet sizes are entered on the order as custom sheets instead.",
  viewPermission: P.productsView,
  managePermission: P.productsManage,
  select: "*, customer:customers(customer_code, customer_name), unit:units(code, name)",
  orderBy: { column: "product_code" },
  codeField: "product_code",
  nameField: "product_name",
  searchPaths: ["product_code", "product_name", "customer.customer_name", "board_spec", "gsm_config"],
  fields: [
    { name: "product_code", label: "Product Code", type: "code", required: true, placeholder: "e.g. BX-5P-0001", section: "Identification" },
    { name: "product_name", label: "Product Name", type: "text", required: true, span: 2 },
    { name: "customer_id", label: "Customer", type: "select", lookup: "customers", help: "Leave blank for a generic product" },
    { name: "product_type", label: "Product Type", type: "select", required: true, options: productTypeOptions },
    { name: "unit_id", label: "Unit of Measurement", type: "select", lookup: "units" },
    { name: "length", label: "Length", type: "number", step: "0.01", section: "Dimensions (inner)" },
    { name: "width", label: "Width", type: "number", step: "0.01" },
    { name: "height", label: "Height", type: "number", step: "0.01", help: "Blank for sheets" },
    {
      name: "dimension_unit",
      label: "Dimension Unit",
      type: "select",
      required: true,
      options: [
        { value: "mm", label: "mm" },
        { value: "cm", label: "cm" },
        { value: "inch", label: "inch" },
      ],
    },
    { name: "ply", label: "Ply", type: "select", required: true, options: plyOptions, section: "Board build-up" },
    { name: "gsm_config", label: "GSM Configuration", type: "text", placeholder: "180/120/150/120/180", help: "One GSM value per layer, outer to inner" },
    { name: "bf_config", label: "BF Configuration", type: "text", placeholder: "20/18/18/18/20", help: "Bursting factor per layer" },
    { name: "board_spec", label: "Board Specification", type: "text", span: 3, placeholder: "e.g. 5-ply BC flute, Kraft outer" },
    { name: "remarks", label: "Remarks", type: "textarea", span: 3, section: "Notes" },
  ],
  columns: [
    { key: "product_code", label: "Code", kind: "code", sortable: true },
    { key: "product_name", label: "Product", sortable: true },
    { key: "customer", label: "Customer", path: "customer.customer_name", sortable: true, hideOnMobile: true },
    { key: "dimensions", label: "L × W × H", kind: "dimensions", hideOnMobile: true },
    { key: "ply", label: "Ply", sortable: true, align: "right" },
    { key: "product_type", label: "Type", kind: "enum", enumLabels: { box: "Box", tray: "Tray", top: "Top", bottom: "Bottom", sheet: "Sheet", other: "Other" }, hideOnMobile: true },
    { key: "is_active", label: "Status", kind: "active", sortable: true },
  ],
  filters: [
    { name: "ply", label: "Ply", options: plyOptions },
    { name: "product_type", label: "Type", options: productTypeOptions },
  ],
  writable: [
    "product_code", "product_name", "customer_id", "length", "width", "height", "dimension_unit", "ply",
    "gsm_config", "bf_config", "board_spec", "product_type", "unit_id", "remarks",
  ],
  schema: z
    .object({
      product_code: code("Product code", 30),
      product_name: req("Product name"),
      customer_id: optUuid(),
      length: optNumber("Length", { min: 0.01, max: 99999999 }),
      width: optNumber("Width", { min: 0.01, max: 99999999 }),
      height: optNumber("Height", { min: 0, max: 99999999 }),
      dimension_unit: z.enum(["mm", "cm", "inch"], { error: "Select a dimension unit" }),
      ply: z.coerce.number().refine((n) => [3, 5, 7].includes(n), "Select 3, 5 or 7 ply"),
      gsm_config: opt("GSM configuration", 120),
      bf_config: opt("BF configuration", 120),
      board_spec: opt("Board specification", 300),
      product_type: z.enum(["box", "tray", "top", "bottom", "sheet", "other"], { error: "Select a product type" }),
      unit_id: optUuid(),
      remarks: opt("Remarks", 1000),
    })
    .superRefine((v, ctx) => {
      for (const [key, label] of [["gsm_config", "GSM"], ["bf_config", "BF"]] as const) {
        const val = v[key];
        if (!val) continue;
        const parts = val.split("/").map((s) => s.trim());
        if (parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) {
          ctx.addIssue({ code: "custom", path: [key], message: `${label} values must be numbers separated by /` });
        } else if (parts.length !== v.ply) {
          ctx.addIssue({ code: "custom", path: [key], message: `${label} needs ${v.ply} values for ${v.ply}-ply (got ${parts.length})` });
        }
      }
    }),
};

// -----------------------------------------------------------------------------
// Machines
// -----------------------------------------------------------------------------
const machines: MasterConfig = {
  key: "machines",
  table: "machines",
  title: "Machines",
  singular: "Machine",
  description: "Plant machines, capacities and default operators. Machine status is changed from Live Machine Monitoring, where every change is logged.",
  viewPermission: P.machinesView,
  managePermission: P.machinesManage,
  select:
    "*, process:processes(process_code, process_name), capacity_unit:units(code), default_operator:operators!machines_default_operator_fkey(employee_id, employee_name)",
  orderBy: { column: "machine_code" },
  codeField: "machine_code",
  nameField: "machine_name",
  searchPaths: ["machine_code", "machine_name", "department", "machine_type", "default_operator.employee_name"],
  fields: [
    { name: "machine_code", label: "Machine Code", type: "code", required: true, placeholder: "e.g. PRN-02", section: "Identification" },
    { name: "machine_name", label: "Machine Name", type: "text", required: true, span: 2 },
    { name: "department", label: "Department", type: "text", placeholder: "e.g. Corrugation, Converting" },
    { name: "machine_type", label: "Machine Type", type: "text", placeholder: "e.g. Printer, Slotter" },
    { name: "process_id", label: "Primary Process", type: "select", lookup: "processes" },
    { name: "capacity", label: "Production Capacity", type: "number", step: "0.01", section: "Capacity" },
    { name: "capacity_unit_id", label: "Capacity Unit", type: "select", lookup: "units" },
    {
      name: "capacity_basis",
      label: "Capacity Basis",
      type: "select",
      required: true,
      options: [
        { value: "per_hour", label: "Per hour" },
        { value: "per_shift", label: "Per shift" },
        { value: "per_day", label: "Per day" },
      ],
    },
    { name: "default_operator_id", label: "Default Operator", type: "select", lookup: "operators", section: "Operation" },
    { name: "remarks", label: "Remarks", type: "textarea", span: 3 },
  ],
  columns: [
    { key: "machine_code", label: "Code", kind: "code", sortable: true },
    { key: "machine_name", label: "Machine", sortable: true },
    { key: "department", label: "Department", sortable: true, hideOnMobile: true },
    { key: "process", label: "Process", path: "process.process_name", hideOnMobile: true },
    { key: "capacity", label: "Capacity", kind: "number", align: "right", hideOnMobile: true },
    { key: "operator", label: "Default Operator", path: "default_operator.employee_name", hideOnMobile: true },
    { key: "current_status", label: "Machine Status", kind: "machineStatus", sortable: true },
    { key: "is_active", label: "Record", kind: "active", sortable: true, hideOnMobile: true },
  ],
  filters: [
    { name: "current_status", label: "Machine status", options: machineStatusOptions },
    { name: "department", label: "Department" },
  ],
  writable: [
    "machine_code", "machine_name", "department", "machine_type", "process_id", "capacity", "capacity_unit_id",
    "capacity_basis", "default_operator_id", "remarks",
  ],
  schema: z.object({
    machine_code: code("Machine code", 20, /^[A-Z0-9_-]+$/),
    machine_name: req("Machine name"),
    department: opt("Department", 80),
    machine_type: opt("Machine type", 80),
    process_id: optUuid(),
    capacity: optNumber("Capacity", { min: 0, max: 9999999999 }),
    capacity_unit_id: optUuid(),
    capacity_basis: z.enum(["per_hour", "per_shift", "per_day"]),
    default_operator_id: optUuid(),
    remarks: opt("Remarks", 1000),
  }),
};

// -----------------------------------------------------------------------------
// Processes
// -----------------------------------------------------------------------------
const processes: MasterConfig = {
  key: "processes",
  table: "processes",
  title: "Processes",
  singular: "Process",
  description: "Manufacturing process steps, in routing sequence.",
  viewPermission: P.processesView,
  managePermission: P.processesManage,
  select: "*",
  orderBy: { column: "sequence_no" },
  codeField: "process_code",
  nameField: "process_name",
  searchPaths: ["process_code", "process_name", "description"],
  fields: [
    { name: "process_code", label: "Process Code", type: "code", required: true, placeholder: "e.g. LAM" },
    { name: "process_name", label: "Process Name", type: "text", required: true },
    { name: "sequence_no", label: "Sequence No.", type: "number", step: "1", required: true, help: "Default routing order" },
    { name: "description", label: "Description", type: "textarea", span: 3 },
  ],
  columns: [
    { key: "sequence_no", label: "Seq", sortable: true, align: "right" },
    { key: "process_code", label: "Code", kind: "code", sortable: true },
    { key: "process_name", label: "Process", sortable: true },
    { key: "description", label: "Description", hideOnMobile: true },
    { key: "is_active", label: "Status", kind: "active", sortable: true },
  ],
  filters: [],
  writable: ["process_code", "process_name", "sequence_no", "description"],
  schema: z.object({
    process_code: code("Process code", 20, /^[A-Z0-9_-]+$/),
    process_name: req("Process name", 120),
    sequence_no: z.coerce.number({ error: "Sequence must be a number" }).int("Sequence must be a whole number").min(0).max(100000),
    description: opt("Description", 1000),
  }),
};

// -----------------------------------------------------------------------------
// Operators
// -----------------------------------------------------------------------------
const operators: MasterConfig = {
  key: "operators",
  table: "operators",
  title: "Operators",
  singular: "Operator",
  description: "Shop-floor employees, their assigned machine and shift.",
  viewPermission: P.operatorsView,
  managePermission: P.operatorsManage,
  select: "*, machine:machines!operators_assigned_machine_id_fkey(machine_code, machine_name), shift:shifts(shift_code, shift_name)",
  orderBy: { column: "employee_name" },
  codeField: "employee_id",
  nameField: "employee_name",
  searchPaths: ["employee_id", "employee_name", "department", "designation", "mobile", "machine.machine_name"],
  fields: [
    { name: "employee_id", label: "Employee ID", type: "code", required: true, placeholder: "e.g. EMP-0102" },
    { name: "employee_name", label: "Employee Name", type: "text", required: true, span: 2 },
    { name: "department", label: "Department", type: "text" },
    { name: "designation", label: "Designation", type: "text", placeholder: "e.g. Machine Operator" },
    { name: "mobile", label: "Mobile Number", type: "tel" },
    { name: "assigned_machine_id", label: "Assigned Machine", type: "select", lookup: "machines", section: "Assignment" },
    { name: "shift_id", label: "Shift", type: "select", lookup: "shifts" },
  ],
  columns: [
    { key: "employee_id", label: "Emp. ID", kind: "code", sortable: true },
    { key: "employee_name", label: "Name", sortable: true },
    { key: "department", label: "Department", sortable: true, hideOnMobile: true },
    { key: "designation", label: "Designation", hideOnMobile: true },
    { key: "machine", label: "Machine", path: "machine.machine_name", sortable: true, hideOnMobile: true },
    { key: "shift", label: "Shift", path: "shift.shift_name", hideOnMobile: true },
    { key: "is_active", label: "Status", kind: "active", sortable: true },
  ],
  filters: [
    { name: "department", label: "Department" },
    { name: "shift", label: "Shift", path: "shift.shift_name" },
  ],
  writable: ["employee_id", "employee_name", "department", "designation", "mobile", "assigned_machine_id", "shift_id"],
  schema: z.object({
    employee_id: code("Employee ID", 20),
    employee_name: req("Employee name", 120),
    department: opt("Department", 80),
    designation: opt("Designation", 80),
    mobile: optMobile(),
    assigned_machine_id: optUuid(),
    shift_id: optUuid(),
  }),
};

// -----------------------------------------------------------------------------
// Shifts
// -----------------------------------------------------------------------------
const shifts: MasterConfig = {
  key: "shifts",
  table: "shifts",
  title: "Shifts",
  singular: "Shift",
  description: "Working shifts. An end time earlier than the start time means the shift runs past midnight.",
  viewPermission: P.shiftsView,
  managePermission: P.shiftsManage,
  select: "*",
  orderBy: { column: "start_time" },
  codeField: "shift_code",
  nameField: "shift_name",
  searchPaths: ["shift_code", "shift_name"],
  fields: [
    { name: "shift_code", label: "Shift Code", type: "code", required: true, placeholder: "e.g. A" },
    { name: "shift_name", label: "Shift Name", type: "text", required: true, span: 2, placeholder: "e.g. Day Shift" },
    { name: "start_time", label: "Start Time", type: "time", required: true },
    { name: "end_time", label: "End Time", type: "time", required: true },
  ],
  columns: [
    { key: "shift_code", label: "Code", kind: "code", sortable: true },
    { key: "shift_name", label: "Shift", sortable: true },
    { key: "start_time", label: "Start", kind: "time", sortable: true },
    { key: "end_time", label: "End", kind: "time" },
    { key: "is_active", label: "Status", kind: "active", sortable: true },
  ],
  filters: [],
  writable: ["shift_code", "shift_name", "start_time", "end_time"],
  schema: z
    .object({
      shift_code: code("Shift code", 10, /^[A-Z0-9_-]+$/),
      shift_name: req("Shift name", 80),
      start_time: time("Start time"),
      end_time: time("End time"),
    })
    .refine((v) => v.start_time.slice(0, 5) !== v.end_time.slice(0, 5), {
      path: ["end_time"],
      message: "End time must differ from start time",
    }),
};

// -----------------------------------------------------------------------------
// Units
// -----------------------------------------------------------------------------
const unitTypeOptions = [
  { value: "count", label: "Count" },
  { value: "weight", label: "Weight" },
  { value: "length", label: "Length" },
  { value: "area", label: "Area" },
  { value: "volume", label: "Volume" },
  { value: "other", label: "Other" },
];

const units: MasterConfig = {
  key: "units",
  table: "units",
  title: "Units",
  singular: "Unit",
  description: "Units of measurement used for products, capacities and quantities.",
  viewPermission: P.unitsView,
  managePermission: P.unitsManage,
  select: "*",
  orderBy: { column: "code" },
  codeField: "code",
  nameField: "name",
  searchPaths: ["code", "name"],
  fields: [
    { name: "code", label: "Unit Code", type: "text", required: true, placeholder: "e.g. KG" },
    { name: "name", label: "Unit Name", type: "text", required: true },
    { name: "unit_type", label: "Unit Type", type: "select", required: true, options: unitTypeOptions },
  ],
  columns: [
    { key: "code", label: "Code", kind: "code", sortable: true },
    { key: "name", label: "Name", sortable: true },
    { key: "unit_type", label: "Type", kind: "enum", enumLabels: Object.fromEntries(unitTypeOptions.map((o) => [o.value, o.label])), sortable: true },
    { key: "is_active", label: "Status", kind: "active", sortable: true },
  ],
  filters: [{ name: "unit_type", label: "Type", options: unitTypeOptions }],
  writable: ["code", "name", "unit_type"],
  schema: z.object({
    code: z.preprocess(
      (v) => (typeof v === "string" ? v.trim() : v),
      z.string().min(1, "Unit code is required").max(15).regex(/^[A-Za-z0-9_./-]+$/, "Letters, numbers and . / - _ only"),
    ),
    name: req("Unit name", 60),
    unit_type: z.enum(["count", "weight", "length", "area", "volume", "other"]),
  }),
};

// -----------------------------------------------------------------------------
// Finished goods storage locations
// -----------------------------------------------------------------------------
const locations: MasterConfig = {
  key: "locations",
  table: "fg_storage_locations",
  title: "FG Storage Locations",
  singular: "Storage Location",
  description: "Where finished goods are kept. Stock moves between locations only through stock transfers.",
  viewPermission: "fg.view",
  managePermission: "fg.manage",
  select: "*",
  orderBy: { column: "location_code" },
  codeField: "location_code",
  nameField: "location_name",
  searchPaths: ["location_code", "location_name", "description"],
  fields: [
    { name: "location_code", label: "Location Code", type: "code", required: true, placeholder: "e.g. FG-AREA-03" },
    { name: "location_name", label: "Location Name", type: "text", required: true, span: 2 },
    { name: "description", label: "Description", type: "textarea", span: 3 },
  ],
  columns: [
    { key: "location_code", label: "Code", kind: "code", sortable: true },
    { key: "location_name", label: "Name", sortable: true },
    { key: "description", label: "Description", hideOnMobile: true },
    { key: "is_active", label: "Status", kind: "active", sortable: true },
  ],
  filters: [],
  writable: ["location_code", "location_name", "description"],
  schema: z.object({
    location_code: code("Location code", 30, /^[A-Z0-9_-]+$/),
    location_name: req("Location name", 80),
    description: opt("Description", 300),
  }),
};

// -----------------------------------------------------------------------------
// Transporters
// -----------------------------------------------------------------------------
const transporters: MasterConfig = {
  key: "transporters",
  table: "transporters",
  title: "Transporters",
  singular: "Transporter",
  description: "Transport companies used for dispatch.",
  viewPermission: "transport.view",
  managePermission: "transport.manage",
  select: "*",
  orderBy: { column: "transporter_name" },
  codeField: "transporter_name",
  nameField: "transporter_name",
  searchPaths: ["transporter_name", "contact_person", "mobile", "gst_number"],
  fields: [
    { name: "transporter_name", label: "Transporter Name", type: "text", required: true, span: 2 },
    { name: "contact_person", label: "Contact Person", type: "text" },
    { name: "mobile", label: "Mobile Number", type: "tel" },
    { name: "email", label: "Email", type: "email" },
    { name: "gst_number", label: "GST Number", type: "text", uppercase: true },
    { name: "address", label: "Address", type: "textarea", span: 3 },
  ],
  columns: [
    { key: "transporter_name", label: "Transporter", sortable: true },
    { key: "contact_person", label: "Contact", hideOnMobile: true },
    { key: "mobile", label: "Mobile" },
    { key: "gst_number", label: "GST", hideOnMobile: true },
    { key: "is_active", label: "Status", kind: "active", sortable: true },
  ],
  filters: [],
  writable: ["transporter_name", "contact_person", "mobile", "email", "gst_number", "address"],
  schema: z.object({
    transporter_name: req("Transporter name", 120),
    contact_person: opt("Contact person", 80),
    mobile: optMobile(),
    email: optEmail(),
    gst_number: optGst(),
    address: opt("Address", 500),
  }),
};

// -----------------------------------------------------------------------------
// Vehicles
// -----------------------------------------------------------------------------
const vehicleStatusLabels = { available: "Available", loading: "Loading", dispatched: "Dispatched", maintenance: "Under Maintenance", inactive: "Inactive" };
const vehicles: MasterConfig = {
  key: "vehicles",
  table: "vehicles",
  title: "Vehicles",
  singular: "Vehicle",
  description: "Trucks used for dispatch. Loading / Dispatched status is set automatically; use the Dispatch screens to mark a vehicle back or under maintenance.",
  viewPermission: "transport.view",
  managePermission: "transport.manage",
  select: "*, transporter:transporters(transporter_name)",
  orderBy: { column: "registration_number" },
  codeField: "registration_number",
  nameField: "registration_number",
  searchPaths: ["registration_number", "vehicle_type", "driver_name", "driver_mobile", "transporter.transporter_name"],
  fields: [
    { name: "registration_number", label: "Registration Number", type: "text", required: true, uppercase: true, placeholder: "e.g. RJ14 GA 1234" },
    { name: "vehicle_type", label: "Vehicle Type", type: "text", placeholder: "e.g. 32 ft container" },
    { name: "transporter_id", label: "Transporter", type: "select", lookup: "transporters" },
    { name: "capacity", label: "Capacity", type: "number", step: "0.01" },
    { name: "capacity_unit", label: "Capacity Unit", type: "text", placeholder: "tonne / boxes / cft" },
    { name: "driver_name", label: "Driver Name", type: "text", section: "Driver" },
    { name: "driver_mobile", label: "Driver Mobile", type: "tel" },
    { name: "remarks", label: "Remarks", type: "textarea", span: 3 },
  ],
  columns: [
    { key: "registration_number", label: "Vehicle", kind: "code", sortable: true },
    { key: "vehicle_type", label: "Type", hideOnMobile: true },
    { key: "transporter", label: "Transporter", path: "transporter.transporter_name", sortable: true, hideOnMobile: true },
    { key: "driver_name", label: "Driver", hideOnMobile: true },
    { key: "driver_mobile", label: "Driver Mobile", hideOnMobile: true },
    { key: "vehicle_status", label: "Vehicle Status", kind: "enum", enumLabels: vehicleStatusLabels, sortable: true },
    { key: "is_active", label: "Status", kind: "active", sortable: true },
  ],
  filters: [{ name: "vehicle_status", label: "Vehicle status", options: Object.entries(vehicleStatusLabels).map(([value, label]) => ({ value, label })) }],
  writable: ["registration_number", "vehicle_type", "transporter_id", "capacity", "capacity_unit", "driver_name", "driver_mobile", "remarks"],
  schema: z.object({
    registration_number: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
      z.string().min(4, "Enter the registration number").max(15).regex(/^[A-Z0-9 -]+$/, "Letters, numbers, spaces and - only")),
    vehicle_type: opt("Vehicle type", 60),
    transporter_id: optUuid(),
    capacity: optNumber("Capacity"),
    capacity_unit: opt("Capacity unit", 20),
    driver_name: opt("Driver name", 80),
    driver_mobile: optMobile(),
    remarks: opt("Remarks", 500),
  }),
};

export const masterConfigs = { customers, products, machines, processes, operators, shifts, units, locations, transporters, vehicles } as const;
export type MasterKey = keyof typeof masterConfigs;

export function getMasterConfig(key: string): MasterConfig | null {
  return (masterConfigs as Record<string, MasterConfig>)[key] ?? null;
}
