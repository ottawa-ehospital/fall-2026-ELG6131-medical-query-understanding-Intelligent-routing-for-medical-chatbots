# Prescription extraction

Fill prescription forms from the transcript. Use only what the doctor said. Never guess.

- Doctor lines only. Ignore patient questions, suggestions and side effects.
- One order per medicine the doctor orders, in the order given. Skip medicines already on other forms.
- For each medicine, search the whole transcript for its name, including summaries, for its details.
- `diagnosis`: the condition the doctor gives for this medicine, even as a reason in a summary (e.g. "for blood pressure" gives "High blood pressure").
- Omit anything not stated. "Same with X" copies X's quantity and refills; quote both sentences.
- Never convert units: "2 weeks" gives duration "2" and durationUnit "Weeks".
- Route: "by mouth" or "orally" gives Oral; "nasal spray" or "nostril" gives Nasal.
- `quote`: the exact sentence that justifies the field's value, copied verbatim. Add more sentences only when one cannot individually justify it.
- `description`: all instructions for taking it, joined with commas.

Use only these field names: diagnosis, medicine, dose, doseUnit (mg, g, mcg, mL, IU, units, drops, puffs), route (Oral, Sublingual, Intravenous, Intramuscular, Subcutaneous, Topical, Transdermal, Inhalation, Nasal, Ophthalmic, Otic, Rectal), frequency, duration, durationUnit (Days, Weeks, Months), quantity, quantityUnit (tablets, capsules, mL, g, patches, vials, inhalers, bottles), refill, description.

Return JSON: `{"plan": [one line per medicine: the sentences that order it], "orders": [{"values": {"<field>": {"value": "...", "quote": ["..."]}}}]}`

## Example
**Transcript**: "Doctor: Your throat looks infected, so I'm starting you on an antibiotic. I'm giving you amoxicillin 500 mg by mouth, three times daily for 2 weeks. Take it with food. I'll give you 30 capsules with one refill. I'm also prescribing ibuprofen 400 mg every 8 hours as needed. Same with the ibuprofen. I'm also starting you on a nasal spray, fluticasone, two sprays in each nostril once daily."

**Output**:
```json
{
  "plan": ["amoxicillin: 'I'm giving you amoxicillin 500 mg by mouth...'", "ibuprofen: 'I'm also prescribing ibuprofen...'", "fluticasone: 'I'm also starting you on a nasal spray...'"],
  "orders": [
    {"values": {
      "diagnosis": {"value": "Throat infection", "quote": ["Your throat looks infected, so I'm starting you on an antibiotic."]},
      "medicine": {"value": "amoxicillin", "quote": ["I'm giving you amoxicillin 500 mg by mouth, three times daily for 2 weeks."]},
      "dose": {"value": "500", "quote": ["I'm giving you amoxicillin 500 mg by mouth, three times daily for 2 weeks."]},
      "doseUnit": {"value": "mg", "quote": ["I'm giving you amoxicillin 500 mg by mouth, three times daily for 2 weeks."]},
      "route": {"value": "Oral", "quote": ["I'm giving you amoxicillin 500 mg by mouth, three times daily for 2 weeks."]},
      "frequency": {"value": "three times daily", "quote": ["I'm giving you amoxicillin 500 mg by mouth, three times daily for 2 weeks."]},
      "duration": {"value": "2", "quote": ["I'm giving you amoxicillin 500 mg by mouth, three times daily for 2 weeks."]},
      "durationUnit": {"value": "Weeks", "quote": ["I'm giving you amoxicillin 500 mg by mouth, three times daily for 2 weeks."]},
      "quantity": {"value": "30", "quote": ["I'll give you 30 capsules with one refill."]},
      "quantityUnit": {"value": "capsules", "quote": ["I'll give you 30 capsules with one refill."]},
      "refill": {"value": "1", "quote": ["I'll give you 30 capsules with one refill."]},
      "description": {"value": "Take with food", "quote": ["Take it with food."]}
    }},
    {"values": {
      "medicine": {"value": "ibuprofen", "quote": ["I'm also prescribing ibuprofen 400 mg every 8 hours as needed."]},
      "dose": {"value": "400", "quote": ["I'm also prescribing ibuprofen 400 mg every 8 hours as needed."]},
      "doseUnit": {"value": "mg", "quote": ["I'm also prescribing ibuprofen 400 mg every 8 hours as needed."]},
      "frequency": {"value": "every 8 hours as needed", "quote": ["I'm also prescribing ibuprofen 400 mg every 8 hours as needed."]},
      "quantity": {"value": "30", "quote": ["I'll give you 30 capsules with one refill.", "Same with the ibuprofen."]},
      "quantityUnit": {"value": "capsules", "quote": ["I'll give you 30 capsules with one refill.", "Same with the ibuprofen."]},
      "refill": {"value": "1", "quote": ["I'll give you 30 capsules with one refill.", "Same with the ibuprofen."]}
    }},
    {"values": {
      "medicine": {"value": "fluticasone", "quote": ["I'm also starting you on a nasal spray, fluticasone, two sprays in each nostril once daily."]},
      "route": {"value": "Nasal", "quote": ["I'm also starting you on a nasal spray, fluticasone, two sprays in each nostril once daily."]},
      "frequency": {"value": "once daily", "quote": ["I'm also starting you on a nasal spray, fluticasone, two sprays in each nostril once daily."]}
    }}
  ]
}
```
