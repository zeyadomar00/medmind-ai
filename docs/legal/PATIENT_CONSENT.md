# Patient consent wording — draft template

> **DRAFT. Not legal advice.** For the clinic (the controller) to adapt with an Egyptian lawyer before any real patient data is processed. Egypt's Personal Data Protection Law (Law 151 of 2020) and its Executive Regulations treat health data as **sensitive personal data**: processing needs the person's explicit consent (or another basis the law allows) and the controller's licence/permit position with the Personal Data Protection Centre (PDPC). Fill every `[bracket]`.

## 1. Care and communication consent (first contact, every channel)
Shown or sent before the clinic keeps a new contact's details (web chat start, first WhatsApp/SMS reply, front desk form):

**Arabic (Egyptian):**
> أهلاً بيك في [اسم العيادة]. علشان نقدر نرد عليك ونحجزلك، هنسجل اسمك ورقمك ورسايلك وأي معلومات صحية تبعتها لنا، ونستخدمها بس لخدمتك في العيادة. بياناتك محفوظة على نظام خاص بالعيادة. ممكن تطلب تشوف بياناتك أو تصححها أو تمسحها في أي وقت على [رقم/إيميل]. سياسة الخصوصية: [رابط]. لو موافق ابعت "موافق".

**English:**
> Welcome to [Clinic name]. To reply and book for you, we record your name, number, messages and any health information you send, and use them only to provide your care at the clinic. Your data is kept on the clinic's own system. You can ask to see, correct or delete it at any time at [phone/e-mail]. Privacy policy: [link]. Reply "I agree" to continue.

Record: the clinic notes the consent (date, channel) on the patient record (a "consent" document or note). [Lawyer: confirm whether a reply message is sufficient evidence or a signed form is required for sensitive data.]

## 2. Automated assistance notice
> نستخدم مساعد آلي بيجهّز ردود مقترحة، وموظف من العيادة بيراجع كل رسالة قبل ما تتبعت. المساعد مش بيشخّص ولا بيوصف علاج.
> We use an automated assistant to prepare suggested replies; a clinic staff member reviews every message before it is sent. It never diagnoses or prescribes.

If an external AI provider is enabled (off by default), add: the provider name, that message excerpts are processed outside Egypt, and the transfer basis. [Lawyer: cross-border transfer permit.]

## 3. Marketing consent (separate, optional, never pre-ticked)
> تحب توصلك رسايل من [اسم العيادة] عن العروض والحملات الصحية؟ (اختياري — تقدر توقفها في أي وقت بإنك تبعت "إلغاء الاشتراك" أو "STOP").
> Would you like to receive offers and health campaigns from [Clinic name]? (Optional. Stop at any time by sending "STOP" or "إلغاء الاشتراك".)

- Appointment confirmations and reminders are **care messages**, not marketing.
- **Implemented in MedMind:**
  - a patient who sends exactly "STOP", "unsubscribe", "إلغاء الاشتراك", "إلغاء", "وقف" (and similar) is marked **opted out** automatically, and an internal note is added;
  - staff can switch "Marketing messages" on the patient profile;
  - campaigns skip opted-out patients.
- [Lawyer: confirm whether marketing needs opt-in (default off) for existing patients; if so, the clinic records opt-ins and the default must change before the first campaign.]

## 4. Minors and representatives
Patients under [18]: consent from a parent or legal guardian. [Lawyer: confirm age and form.]

## 5. Withdrawal
Withdrawing consent stops processing for that purpose from then on. It does not undo earlier lawful processing. Medical-record retention duties may still apply (see DATA_RETENTION_POLICY.md).
