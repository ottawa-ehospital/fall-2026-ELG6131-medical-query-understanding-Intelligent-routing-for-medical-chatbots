# Glossary

## Orders

**Order**:
A request the doctor makes during a consultation for something to happen to the patient: a drug prescription or a laboratory requisition.
_Avoid_: request, form (a form is the document, not the intent)

**Order draft**:
The in-progress, unsent state of one Order, including its field values, Flags and approval status. Lives only in the frontend and is discarded or sent.
_Avoid_: pending order, working copy

**Form template**:
Declarative config describing one form type: its fields (name, label, required, type, source, options), the layout that arranges them on the page, and the kind of destination it is sent to. Adding a new form means adding a Form template, not core code.
_Avoid_: schema, layout

**Orders in progress**:
A patient's Order drafts, each with its chosen destination. Several can be worked on at once and each approved one sent alone or together. Kept only until the page is reloaded.
_Avoid_: queue, basket

**Subject**:
What a single-subject Order is about (a prescription's medicine). Auto-fill never mixes details of another subject into it, or repeats one already ordered for the patient.
_Avoid_: item

**Hint**:
A note under a pre-filled field asking the doctor to check it. Unlike a Flag, it does not block Approve and clears when the field is edited.
_Avoid_: warning

**Session owner**:
The Patient ID that a dashboard session (transcript, summary, review) belongs to. While another ID is selected the session is hidden and cannot be generated from or saved.
_Avoid_: session patient

**Flag**:
A marker on a required field that is empty, or on a laboratory requisition with no test ordered. Clears when the field gets a non-empty value or a test is ordered. Unresolved Flags block Approve.
_Avoid_: warning, error, validation error

**Approve**:
The doctor's explicit click declaring an Order draft complete and correct. Allowed only with zero unresolved Flags; any later edit revokes it. Not authentication or a signature.
_Avoid_: sign, confirm, submit

**Dispatch (send)**:
Delivering an approved Order to a chosen destination (pharmacy or lab, by form type). Only an approved Order draft can be dispatched. In the prototype it only adds the Order to the Sent list; nothing leaves the browser.
_Avoid_: submit, transmit

**Sent list**:
The on-screen, in-memory record of dispatched Orders, showing type, patient, destination and timestamp. Entries open read-only.
_Avoid_: history, outbox
