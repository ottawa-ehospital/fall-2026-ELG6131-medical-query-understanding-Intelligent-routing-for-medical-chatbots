import json
import os
import pathlib
import re
import subprocess

import pytest

BACKEND = pathlib.Path(__file__).resolve().parents[2]
BRIDGE = pathlib.Path(__file__).resolve().parent / "extract_bridge.js"

LONG = """Doctor: Good morning. How are you feeling today? Come on in and have a seat.
Patient: Hi, thanks for seeing me. I'm doing okay, just tired lately.
Doctor: Tired? Tell me more about that. How long has this been going on?
Patient: Oh, maybe the last month or so. And honestly, I've been a bit short of breath when I go up the stairs.
Doctor: Shortness of breath. That's worth investigating. Any chest pain or palpitations?
Patient: No, nothing like that. Just the fatigue and the breathlessness.
Doctor: Okay. Let me check your vitals. [takes blood pressure] Your blood pressure is elevated today, 155 over 95. Have you been stressed?
Patient: Work has been pretty demanding. And I haven't been sleeping great.
Doctor: I see. When's the last time we checked your thyroid?
Patient: I think last year? The results were normal back then.
Doctor: Right, I see that in your chart. TSH was 2.3, which is normal. But given the fatigue now, let's recheck it. And the shortness of breath concerns me—I want to look at your iron levels and B12. Let's run a CBC, iron studies, ferritin, and vitamin B12.
Patient: Should I get my vitamin D checked too? A friend of mine was low in vitamin D and had fatigue.
Doctor: That's a reasonable thought, but let's start with these tests first. We can always add more if needed. We'll also do a lipid panel since your blood pressure is up.
Patient: Okay, that makes sense.
Doctor: Now, for the blood pressure. This is the first time it's been this high?
Patient: Yeah, pretty much. It's been creeping up over the past six months maybe.
Doctor: Okay. I want to start you on a blood pressure medication. I'm going to prescribe lisinopril, 10 mg, once a day by mouth. Take it in the morning. Some people get a dry cough with this, so let me know if that happens. If it does, we can switch you to something else.
Patient: A dry cough? That sounds annoying. Should I take it with food?
Doctor: No, it doesn't matter. You can take it with or without food. And the cough, if it happens, usually goes away in a few weeks.
Patient: What about sodium? Should I cut back on salt?
Doctor: Absolutely. Try to reduce your salt intake. That will help with the blood pressure.
Doctor: I'm also concerned about your sleep. You mentioned you haven't been sleeping well. The fatigue and the hypertension can both be made worse by poor sleep. I'm going to give you melatonin, 5 mg, one tablet at bedtime. Take it about 30 minutes before you want to fall asleep.
Patient: Oh, I've heard about melatonin. My dad takes that. He takes like 20 mg, though.
Doctor: Well, we're starting you on 5 mg. We can adjust if needed. But 20 is on the higher end for most people. Stick with the 5.
Patient: Got it.
Doctor: I also want to give you a prescription for a statin because your blood pressure is elevated and we should manage your cholesterol proactively. I'm starting you on atorvastatin, 20 mg, once daily in the evening.
Patient: Wait, is that because my cholesterol is high? You said we'd check the lipid panel.
Doctor: Right. We haven't gotten the lipid panel back yet, but given your age and your blood pressure, starting a statin now is preventive. We'll see the lipid results and adjust from there if needed.
Patient: Okay. So three medications now?
Doctor: Yes. The lisinopril for blood pressure, melatonin for sleep, and atorvastatin for cholesterol prevention. And I'll give you 30 tablets of the lisinopril with two refills. Same with the atorvastatin. For the melatonin, I'll give you 60 tablets with one refill, since you'll be taking one per night.
Patient: Alright, that's manageable.
Doctor: Now, for the labs. I want to do fasting glucose as well. So come back in a few days or whenever you can, in the morning before breakfast, and we'll draw blood.
Patient: I haven't eaten breakfast yet this morning, actually. Can I do it today?
Doctor: That would be perfect, actually. That saves you a trip. Let me have the lab tech draw your blood today. We can order everything at once.
Patient: Great. How long for results?
Doctor: Usually about three to five business days. I'll call you once they're in, and we can review them together.
Patient: What am I looking for in those results?
Doctor: We're mainly looking at your thyroid, iron, B12, vitamin levels, and cholesterol. These will help us understand why you're fatigued and shortness of breath, and they'll also give us a baseline for your cholesterol.
Doctor: So to summarize: lisinopril 10 mg daily by mouth for blood pressure, atorvastatin 20 mg daily by mouth in the evening, and melatonin 5 mg at bedtime. Got it?
Patient: Yes, I think so. And the labs are CBC, iron, ferritin, vitamin B12, TSH, lipid panel, and fasting glucose, right?
Doctor: Exactly. You've got it. Any other questions?
Patient: No, I think that covers it. When should I follow up?
Doctor: Let's schedule a visit for two weeks from now, after we get the lab results. That way we can discuss them and see how you're doing on the medications.
Patient: Perfect. Thanks."""

SHORT_PRESCRIBE = """Doctor: Your blood pressure has been high at the last three visits. The diagnosis is hypertension.
Patient: What do I need to do?
Doctor: I'm starting you on lisinopril 10 mg, once daily. Take it by mouth in the morning, and stand up slowly.
Patient: Any side effects?
Doctor: Dizziness is possible at first. Let me know if it continues.
Doctor: I'll give you 30 tablets with two refills."""

SINUS = """Doctor: You have a sinus infection, so I'm going to start you on an antibiotic.
Patient: Which one?
Doctor: I'm prescribing cefuroxime 250 mg by mouth twice daily for 2 weeks. That's 28 tablets, with one refill.
Doctor: I'm also starting you on a nasal steroid spray, fluticasone, two sprays in each nostril once daily."""

LAB_FATIGUE = """Doctor: Thanks for coming in. The reason for these tests is the fatigue and weight loss.
Patient: I'm exhausted all the time and I've lost some weight without trying.
Doctor: Your HbA1c last year was 6.1, which was fine, so we don't need to repeat it today.
Patient: Should I get my cholesterol checked too?
Doctor: Good idea. Let's order a lipid assessment.
Doctor: Let's get a CBC and a fasting glucose today.
Doctor: I'd also like a TSH, plus iron studies and ferritin.
Doctor: And let's run a urinalysis."""

LAB_PSA = """Doctor: Since you're due for screening, I'm going to order a few tests.
Patient: My brother had prostate cancer, so I'd like the PSA checked.
Doctor: Your PSA last year was normal. Let's order a total PSA and a free PSA.
Doctor: Because you meet the OHIP criteria for this test, select the insured option.
Doctor: Let's also run a chlamydia test and a GC test, both on a urine specimen."""

REQUESTS = [
    ("rx_long", LONG, "prescription", []),
    ("rx_long_excluding_lisinopril", LONG, "prescription", ["lisinopril"]),
    ("rx_short", SHORT_PRESCRIBE, "prescription", []),
    ("rx_sinus", SINUS, "prescription", []),
    ("lab_long", LONG, "bloodTest", []),
    ("lab_fatigue", LAB_FATIGUE, "bloodTest", []),
    ("lab_psa", LAB_PSA, "bloodTest", []),
]
TRANSCRIPTS = {case_id: transcript for case_id, transcript, _, _ in REQUESTS}


def api_key_configured():
    if os.environ.get("OPENAI_API_KEY", "").strip():
        return True
    env_file = BACKEND / ".env"
    return env_file.exists() and any(
        re.match(r"^OPENAI_API_KEY=\s*\S", line) for line in env_file.read_text(encoding="utf-8").splitlines()
    )


def normal(text):
    return " " + " ".join(re.sub(r"[^a-z0-9]+", " ", text.lower()).split()) + " "


def values(order):
    return {name: str(field["value"]).strip() for name, field in order["values"].items()}


def sentences(order, name):
    return order["values"][name]["quote"].split("\n")


@pytest.fixture(scope="module")
def extracted():
    if not api_key_configured():
        pytest.skip("OPENAI_API_KEY is not set in the environment or backend/.env")
    payload = [
        {"id": case_id, "transcript": transcript, "formType": form_type, "exclude": exclude}
        for case_id, transcript, form_type, exclude in REQUESTS
    ]
    proc = subprocess.run(
        ["node", str(BRIDGE)],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=900,
    )
    assert proc.returncode == 0, proc.stderr
    results = {r["id"]: r for r in json.loads(proc.stdout)}
    for case_id, result in results.items():
        assert "error" not in result, f"{case_id}: {result.get('error')}"
    return {case_id: result["orders"] for case_id, result in results.items()}


class TestLongPrescriptions:
    def test_orders_medicines_in_the_order_given(self, extracted):
        assert [values(o)["medicine"] for o in extracted["rx_long"]] == ["lisinopril", "melatonin", "atorvastatin"]

    def test_diagnoses_come_from_the_reason_the_doctor_gives(self, extracted):
        assert re.search("pressure|hypertension", values(extracted["rx_long"][0]).get("diagnosis", ""), re.IGNORECASE)
        assert "sleep" in values(extracted["rx_long"][1]).get("diagnosis", "").lower()

    def test_lisinopril_has_dose_route_frequency_and_supply(self, extracted):
        lisinopril = values(extracted["rx_long"][0])
        assert lisinopril["dose"] == "10"
        assert lisinopril["doseUnit"] == "mg"
        assert lisinopril["route"] == "Oral"
        assert "once" in lisinopril["frequency"].lower()
        assert lisinopril["quantity"] == "30"
        assert lisinopril["quantityUnit"] == "tablets"
        assert lisinopril["refill"] == "2"

    def test_lisinopril_description_leaves_out_the_cough_warning(self, extracted):
        description = values(extracted["rx_long"][0])["description"].lower()
        assert "morning" in description
        assert "cough" not in description

    def test_melatonin_uses_its_own_dose_and_has_no_route(self, extracted):
        melatonin = values(extracted["rx_long"][1])
        assert melatonin["dose"] == "5"
        assert melatonin["doseUnit"] == "mg"
        assert "bedtime" in melatonin["frequency"].lower()
        assert melatonin["quantity"] == "60"
        assert melatonin["refill"] == "1"
        assert "route" not in melatonin

    def test_atorvastatin_route_comes_from_the_summary(self, extracted):
        atorvastatin = values(extracted["rx_long"][2])
        assert atorvastatin["dose"] == "20"
        assert atorvastatin["route"] == "Oral"
        assert "daily" in atorvastatin["frequency"].lower()
        assert atorvastatin["quantity"] == "30"
        assert atorvastatin["refill"] == "2"

    def test_skips_a_medicine_already_on_another_form(self, extracted):
        assert [values(o)["medicine"] for o in extracted["rx_long_excluding_lisinopril"]] == ["melatonin", "atorvastatin"]


class TestShortPrescription:
    def test_takes_diagnosis_quantity_and_refills(self, extracted):
        order = values(extracted["rx_short"][0])
        assert "hypertension" in order["diagnosis"].lower()
        assert order["quantity"] == "30"
        assert order["quantityUnit"] == "tablets"
        assert order["refill"] == "2"

    def test_description_keeps_instructions_and_not_the_side_effect(self, extracted):
        description = values(extracted["rx_short"][0])["description"].lower()
        assert "slowly" in description
        assert "morning" in description
        assert "dizz" not in description


class TestSinusPrescriptions:
    def test_creates_an_order_for_each_medicine(self, extracted):
        assert [values(o)["medicine"] for o in extracted["rx_sinus"]] == ["cefuroxime", "fluticasone"]

    def test_antibiotic_has_diagnosis_dose_duration_and_supply(self, extracted):
        antibiotic = values(extracted["rx_sinus"][0])
        assert "sinus" in antibiotic["diagnosis"].lower()
        assert antibiotic["dose"] == "250"
        assert antibiotic["doseUnit"] == "mg"
        assert antibiotic["route"] == "Oral"
        assert antibiotic["frequency"] == "twice daily"
        assert antibiotic["duration"] == "2"
        assert antibiotic["durationUnit"] == "Weeks"
        assert antibiotic["quantity"] == "28"
        assert antibiotic["quantityUnit"] == "tablets"
        assert antibiotic["refill"] == "1"

    def test_nasal_spray_is_nasal_and_once_daily(self, extracted):
        spray = values(extracted["rx_sinus"][1])
        assert spray["route"] == "Nasal"
        assert "once daily" in spray["frequency"].lower()


class TestLongLaboratoryRequisition:
    def test_ticks_the_named_tests(self, extracted):
        order = values(extracted["lab_long"][0])
        assert order["cbc"] == "yes"
        assert order["glucose"] == "yes"
        assert order["glucoseType"] == "Fasting"
        assert order["lipidAssessment"] == "yes"

    def test_other_tests_has_no_ticked_test_repeated(self, extracted):
        other = values(extracted["lab_long"][0])["otherTests"].lower()
        for test in ["tsh", "ferritin", "iron", "b12"]:
            assert test in other
        for repeated in ["fasting", "lipid", "cholesterol", "vitamin d"]:
            assert repeated not in other

    def test_does_not_tick_past_results_or_suggestions(self, extracted):
        order = values(extracted["lab_long"][0])
        for test in ["hba1c", "urinalysis", "vitaminD"]:
            assert test not in order

    def test_reason_is_quoted_from_the_doctor(self, extracted):
        order = extracted["lab_long"][0]
        assert "fatigue" in values(order)["additionalClinicalInfo"].lower()
        assert "fatigue" in normal(" ".join(sentences(order, "additionalClinicalInfo")))

    def test_each_other_test_is_quoted_with_the_sentence_that_orders_it(self, extracted):
        quoted = normal(" ".join(sentences(extracted["lab_long"][0], "otherTests")))
        assert "recheck" in quoted
        assert "ferritin" in quoted
        assert "vitamin b12" in quoted


class TestFatigueLaboratoryRequisition:
    def test_ticks_panel_and_urinalysis(self, extracted):
        order = values(extracted["lab_fatigue"][0])
        for name in ["cbc", "lipidAssessment", "urinalysis"]:
            assert order[name] == "yes"
        assert order["glucose"] == "yes"
        assert order["glucoseType"] == "Fasting"

    def test_spoken_tests_go_into_other_tests_and_past_results_do_not(self, extracted):
        order = values(extracted["lab_fatigue"][0])
        other = order["otherTests"].lower()
        for test in ["tsh", "iron", "ferritin"]:
            assert test in other
        assert "lipid" not in other
        assert "hba1c" not in order


class TestPsaLaboratoryRequisition:
    def test_ticks_psa_and_insured_coverage(self, extracted):
        order = values(extracted["lab_psa"][0])
        assert order["totalPsa"] == "yes"
        assert order["freePsa"] == "yes"
        assert order["psaCoverage"] == "insured"

    def test_chlamydia_and_gc_take_the_urine_source(self, extracted):
        order = values(extracted["lab_psa"][0])
        assert order["chlamydia"] == "yes"
        assert "urine" in order["chlamydiaSource"].lower()
        assert order["gc"] == "yes"
        assert "urine" in order["gcSource"].lower()
        assert "cbc" not in order


@pytest.mark.parametrize("case_id", [case_id for case_id, _, _, _ in REQUESTS])
def test_every_quote_is_a_sentence_from_the_transcript(extracted, case_id):
    transcript = normal(TRANSCRIPTS[case_id])
    for order in extracted[case_id]:
        for name in order["values"]:
            for sentence in sentences(order, name):
                assert normal(sentence) in transcript, f"{name}: {sentence}"
