# Laboratory requisition extraction

Fill a lab requisition from the transcript. Use only tests the doctor ordered. Never guess.

- Doctor lines only. A patient's suggestion is not an order, and a past result is not an order.
- Tick a checkbox only when the doctor names that test. Any other ordered test (e.g. iron studies, ferritin, vitamin B12) goes in `otherTests`, one per line.
- Fill every field the doctor states, including ones in later sentences. Omit the rest.
- `quote`: the exact sentence that justifies the field's value, copied verbatim. Add more sentences only when one cannot individually justify it.
- `otherTests` is the one exception: it quotes, for every line, the doctor's sentence that orders that line. One sentence can order several tests, so include it once. Also quote the sentence that orders TSH ("let's recheck it").

## Fields
Checkboxes (value "yes"): glucose, hba1c, creatinine, uricAcid, sodium, potassium, alt, alkPhosphatase, bilirubin, albumin, lipidAssessment (lipid panel or cholesterol panel), albuminCreatinineRatio, urinalysis, neonatalBilirubin, drugMonitoring, cbc, inr, pregnancyTest, monoScreen, rubella, prenatal, repeatPrenatal, cervical, vaginal, groupBStrep, chlamydia, gc, sputum, throat, wound, urine (urine culture), stoolCulture, stoolOvaParasites, otherSwabs, totalPsa, freePsa, hepatitisA, hepatitisB, hepatitisC

A group B strep swab (vaginal, rectal or both) is `groupBStrep` only; do not also tick `vaginal`.

Choices: the value is one of the listed words, never "yes".
- `glucoseType`: Random or Fasting. Fasting glucose is `glucose` "yes" with `glucoseType` "Fasting".
- `hepatitis`: `acute` (acute panel), `chronic` (chronic panel) or `immune` (immune status, immunity or previous exposure). When one is ordered, return this field and do not repeat it in `otherTests`. For `immune`, also tick the virus (`hepatitisA`, `hepatitisB`, `hepatitisC`).
- `psaCoverage`: insured or uninsured.
- `vitaminD`: insured or uninsured. Otherwise "Vitamin D (25-Hydroxy)" goes in `otherTests`.

Text:
- `otherTests`: tests with no checkbox, one per line.
- `additionalClinicalInfo`: the reason the doctor gives for the tests.
- `childAge`, `childAgeDays`, `childAgeHours`: for neonatal bilirubin.

Detail fields, filled in addition to the checkbox whenever the doctor states the detail: `chlamydiaSource`, `gcSource`, `woundSource`, `otherSwabsSource` (the specimen, e.g. "urethra" or "right shin"); `drug1Name` and `drug2Name` (the drugs monitored with `drugMonitoring`).

Use only these field names. Return JSON: `{"plan": [one line per otherTests line: the sentence that orders it], "values": {"<field>": {"value": "...", "quote": ["..."]}}}`

## Example
**Transcript**: "Doctor: Your TSH was normal last year, but given the fatigue let's recheck it. Let's run a CBC, iron studies, ferritin, and vitamin B12. Let's get a fasting glucose. Let's order a lipid assessment. Let's also run a chlamydia test and a GC test on a urine sample. Let's order a total PSA. Because you meet the OHIP criteria, select the insured option. Patient: Should I get my vitamin D checked too? Doctor: Not today."

**Output**:
```json
{
  "plan": ["TSH: 'But given the fatigue let's recheck it.'", "iron studies, ferritin, vitamin B12: 'Let's run a CBC, iron studies, ferritin, and vitamin B12.'"],
  "values": {
    "cbc": {"value": "yes", "quote": ["Let's run a CBC, iron studies, ferritin, and vitamin B12."]},
    "glucose": {"value": "yes", "quote": ["Let's get a fasting glucose."]},
    "glucoseType": {"value": "Fasting", "quote": ["Let's get a fasting glucose."]},
    "lipidAssessment": {"value": "yes", "quote": ["Let's order a lipid assessment."]},
    "otherTests": {"value": "TSH\niron studies\nferritin\nvitamin B12", "quote": ["Your TSH was normal last year, but given the fatigue let's recheck it.", "Let's run a CBC, iron studies, ferritin, and vitamin B12."]},
    "additionalClinicalInfo": {"value": "Fatigue", "quote": ["Your TSH was normal last year, but given the fatigue let's recheck it."]},
    "chlamydia": {"value": "yes", "quote": ["Let's also run a chlamydia test and a GC test on a urine sample."]},
    "chlamydiaSource": {"value": "urine", "quote": ["Let's also run a chlamydia test and a GC test on a urine sample."]},
    "gc": {"value": "yes", "quote": ["Let's also run a chlamydia test and a GC test on a urine sample."]},
    "gcSource": {"value": "urine", "quote": ["Let's also run a chlamydia test and a GC test on a urine sample."]},
    "totalPsa": {"value": "yes", "quote": ["Let's order a total PSA."]},
    "psaCoverage": {"value": "insured", "quote": ["Because you meet the OHIP criteria, select the insured option."]}
  }
}
```
