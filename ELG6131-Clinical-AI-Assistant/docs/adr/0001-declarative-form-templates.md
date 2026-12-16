# Define order forms as declarative templates

The Orders prototype started with placeholder forms that had to be replaced once the real ones arrived. We define each form as a declarative Form template (fields with name, label, required, type and source; a layout of headings, columns and rows) that the order draft logic and UI render generically, instead of hand-coding each form.

The eHospital Prescription Form and Laboratory Requisition replaced the placeholders this way. Both hold a single order each, so repeating line items were removed, and the surgery requisition was dropped because no real form exists for it.

Adding or replacing a real form is then a config change; flags, approval, extraction mapping and rendering need no changes. The cost is a small template schema to maintain, and forms with unusual layout or logic may eventually need an escape hatch.

## Considered Options

- **Hard-coded components per form**: simplest to start, but each real form would require new core code and duplicated flag/approval logic.
- **Declarative templates (chosen)**: one generic engine, forms as data.
