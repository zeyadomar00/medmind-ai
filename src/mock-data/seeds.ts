import type { Branch, LocalizedText, Service, Staff } from "@/types";

/* ------------------------------------------------------------------ */
/* Clinic reference data                                              */
/* ------------------------------------------------------------------ */

export const CLINIC = {
  name: { en: "Cairo Medical Center", ar: "مركز القاهرة الطبي" } satisfies LocalizedText,
  short: "CMC",
};

export const BRANCHES: Branch[] = [
  {
    id: "br_nasr",
    name: { en: "Nasr City", ar: "مدينة نصر" },
    address: { en: "14 Abbas El-Akkad St, Nasr City", ar: "14 شارع عباس العقاد، مدينة نصر" },
    phone: "+20222718800",
  },
  {
    id: "br_maadi",
    name: { en: "Maadi", ar: "المعادي" },
    address: { en: "Road 9, Maadi", ar: "شارع 9، المعادي" },
    phone: "+20223581900",
  },
  {
    id: "br_zayed",
    name: { en: "Sheikh Zayed", ar: "الشيخ زايد" },
    address: { en: "Arkan Plaza, Sheikh Zayed", ar: "أركان بلازا، الشيخ زايد" },
    phone: "+20238512200",
  },
];

export const STAFF: Staff[] = [
  { id: "st_owner", name: { en: "Dr. Hesham Fawzy", ar: "د. هشام فوزي" }, role: "owner", email: "hesham.fawzy@cmc-eg.com", phone: "+201001234510", branchId: "br_nasr", avatarHue: 210 },
  { id: "st_omar", name: { en: "Omar Khaled", ar: "عمر خالد" }, role: "manager", email: "omar.khaled@cmc-eg.com", phone: "+201112345601", branchId: "br_nasr", avatarHue: 172 },
  { id: "st_mona", name: { en: "Mona Adel", ar: "منى عادل" }, role: "receptionist", email: "mona.adel@cmc-eg.com", phone: "+201223456702", branchId: "br_nasr", avatarHue: 330 },
  { id: "st_salma", name: { en: "Salma Tarek", ar: "سلمى طارق" }, role: "receptionist", email: "salma.tarek@cmc-eg.com", phone: "+201554567803", branchId: "br_maadi", avatarHue: 20 },
  { id: "st_youssef", name: { en: "Youssef Nabil", ar: "يوسف نبيل" }, role: "receptionist", email: "youssef.nabil@cmc-eg.com", phone: "+201065678904", branchId: "br_zayed", avatarHue: 260 },
  { id: "st_rana", name: { en: "Rana Essam", ar: "رنا عصام" }, role: "coordinator", email: "rana.essam@cmc-eg.com", phone: "+201146789005", branchId: "br_nasr", avatarHue: 290 },
  { id: "st_mostafa", name: { en: "Mostafa Gamal", ar: "مصطفى جمال" }, role: "coordinator", email: "mostafa.gamal@cmc-eg.com", phone: "+201287890106", branchId: "br_maadi", avatarHue: 140 },
  { id: "dr_ahmed", name: { en: "Dr. Ahmed Hassan", ar: "د. أحمد حسن" }, role: "doctor", specialty: "dentistry", email: "ahmed.hassan@cmc-eg.com", phone: "+201008901207", branchId: "br_nasr", avatarHue: 200 },
  { id: "dr_sarah", name: { en: "Dr. Sarah Mohamed", ar: "د. سارة محمد" }, role: "doctor", specialty: "dermatology", email: "sarah.mohamed@cmc-eg.com", phone: "+201119012308", branchId: "br_maadi", avatarHue: 350 },
  { id: "dr_mahmoud", name: { en: "Dr. Mahmoud Ali", ar: "د. محمود علي" }, role: "doctor", specialty: "orthopedics", email: "mahmoud.ali@cmc-eg.com", phone: "+201220123409", branchId: "br_zayed", avatarHue: 40 },
  { id: "dr_yasmin", name: { en: "Dr. Yasmin Farouk", ar: "د. ياسمين فاروق" }, role: "doctor", specialty: "dentistry", email: "yasmin.farouk@cmc-eg.com", phone: "+201551234510", branchId: "br_maadi", avatarHue: 300 },
  { id: "dr_karim", name: { en: "Dr. Karim Adel", ar: "د. كريم عادل" }, role: "doctor", specialty: "dermatology", email: "karim.adel@cmc-eg.com", phone: "+201062345611", branchId: "br_nasr", avatarHue: 110 },
  { id: "dr_hana", name: { en: "Dr. Hana Samir", ar: "د. هنا سمير" }, role: "doctor", specialty: "general", email: "hana.samir@cmc-eg.com", phone: "+201143456712", branchId: "br_zayed", avatarHue: 230 },
];

/** The signed-in demo user */
export const CURRENT_USER_ID = "st_omar";

export const SERVICES: Service[] = [
  { id: "sv_dent_consult", name: { en: "Dental Consultation", ar: "كشف أسنان" }, specialty: "dentistry", durationMin: 30 },
  { id: "sv_scaling", name: { en: "Scaling & Polishing", ar: "تنظيف وتلميع" }, specialty: "dentistry", durationMin: 45 },
  { id: "sv_whitening", name: { en: "Teeth Whitening", ar: "تبييض الأسنان" }, specialty: "dentistry", durationMin: 60 },
  { id: "sv_root_canal", name: { en: "Root Canal Treatment", ar: "علاج عصب" }, specialty: "dentistry", durationMin: 90 },
  { id: "sv_implant", name: { en: "Dental Implant", ar: "زراعة أسنان" }, specialty: "dentistry", durationMin: 120 },
  { id: "sv_aligners", name: { en: "Clear Aligners", ar: "تقويم شفاف" }, specialty: "dentistry", durationMin: 45 },
  { id: "sv_derm_consult", name: { en: "Dermatology Consultation", ar: "كشف جلدية" }, specialty: "dermatology", durationMin: 30 },
  { id: "sv_laser", name: { en: "Laser Hair Removal", ar: "إزالة الشعر بالليزر" }, specialty: "dermatology", durationMin: 45 },
  { id: "sv_botox", name: { en: "Botox", ar: "بوتوكس" }, specialty: "dermatology", durationMin: 30 },
  { id: "sv_filler", name: { en: "Dermal Fillers", ar: "فيلر" }, specialty: "dermatology", durationMin: 45 },
  { id: "sv_hydrafacial", name: { en: "HydraFacial", ar: "هيدرافيشيال" }, specialty: "dermatology", durationMin: 60 },
  { id: "sv_prp_hair", name: { en: "PRP Hair Treatment", ar: "بلازما للشعر" }, specialty: "dermatology", durationMin: 45 },
  { id: "sv_ortho_consult", name: { en: "Orthopedic Consultation", ar: "كشف عظام" }, specialty: "orthopedics", durationMin: 30 },
  { id: "sv_physio", name: { en: "Physiotherapy Session", ar: "جلسة علاج طبيعي" }, specialty: "orthopedics", durationMin: 45 },
  { id: "sv_knee_inj", name: { en: "Knee Injection", ar: "حقن الركبة" }, specialty: "orthopedics", durationMin: 30 },
  { id: "sv_checkup", name: { en: "General Check-up", ar: "كشف عام" }, specialty: "general", durationMin: 20 },
];

/** Relative demand per service for lead generation */
export const SERVICE_DEMAND: Record<string, number> = {
  sv_dent_consult: 9, sv_scaling: 7, sv_whitening: 8, sv_root_canal: 4, sv_implant: 4, sv_aligners: 3,
  sv_derm_consult: 8, sv_laser: 9, sv_botox: 6, sv_filler: 4, sv_hydrafacial: 6, sv_prp_hair: 4,
  sv_ortho_consult: 5, sv_physio: 5, sv_knee_inj: 3, sv_checkup: 4,
};

/* ------------------------------------------------------------------ */
/* Egyptian names (parallel EN / AR)                                  */
/* ------------------------------------------------------------------ */

export const MALE_FIRST: LocalizedText[] = [
  { en: "Ahmed", ar: "أحمد" }, { en: "Mohamed", ar: "محمد" }, { en: "Mahmoud", ar: "محمود" },
  { en: "Omar", ar: "عمر" }, { en: "Youssef", ar: "يوسف" }, { en: "Mostafa", ar: "مصطفى" },
  { en: "Karim", ar: "كريم" }, { en: "Hassan", ar: "حسن" }, { en: "Ali", ar: "علي" },
  { en: "Ibrahim", ar: "إبراهيم" }, { en: "Khaled", ar: "خالد" }, { en: "Amr", ar: "عمرو" },
  { en: "Tarek", ar: "طارق" }, { en: "Hossam", ar: "حسام" }, { en: "Sherif", ar: "شريف" },
  { en: "Waleed", ar: "وليد" }, { en: "Islam", ar: "إسلام" }, { en: "Hazem", ar: "حازم" },
  { en: "Ziad", ar: "زياد" }, { en: "Adham", ar: "أدهم" }, { en: "Mazen", ar: "مازن" },
  { en: "Seif", ar: "سيف" }, { en: "Abdallah", ar: "عبد الله" }, { en: "Hany", ar: "هاني" },
];

export const FEMALE_FIRST: LocalizedText[] = [
  { en: "Sara", ar: "سارة" }, { en: "Nour", ar: "نور" }, { en: "Mariam", ar: "مريم" },
  { en: "Fatma", ar: "فاطمة" }, { en: "Aya", ar: "آية" }, { en: "Salma", ar: "سلمى" },
  { en: "Yasmin", ar: "ياسمين" }, { en: "Hana", ar: "هنا" }, { en: "Dina", ar: "دينا" },
  { en: "Rana", ar: "رنا" }, { en: "Heba", ar: "هبة" }, { en: "Menna", ar: "منة" },
  { en: "Nada", ar: "ندى" }, { en: "Reem", ar: "ريم" }, { en: "Laila", ar: "ليلى" },
  { en: "Mai", ar: "مي" }, { en: "Shahd", ar: "شهد" }, { en: "Farida", ar: "فريدة" },
  { en: "Habiba", ar: "حبيبة" }, { en: "Malak", ar: "ملك" }, { en: "Esraa", ar: "إسراء" },
  { en: "Marwa", ar: "مروة" }, { en: "Noha", ar: "نهى" }, { en: "Rania", ar: "رانيا" },
];

export const FAMILY: LocalizedText[] = [
  { en: "Mohamed", ar: "محمد" }, { en: "Hassan", ar: "حسن" }, { en: "Ali", ar: "علي" },
  { en: "Ibrahim", ar: "إبراهيم" }, { en: "Khaled", ar: "خالد" }, { en: "Mahmoud", ar: "محمود" },
  { en: "Abdelrahman", ar: "عبد الرحمن" }, { en: "El-Sayed", ar: "السيد" }, { en: "Mostafa", ar: "مصطفى" },
  { en: "Fathy", ar: "فتحي" }, { en: "Samir", ar: "سمير" }, { en: "Saleh", ar: "صالح" },
  { en: "Gamal", ar: "جمال" }, { en: "Adel", ar: "عادل" }, { en: "Fouad", ar: "فؤاد" },
  { en: "Ramadan", ar: "رمضان" }, { en: "Shawky", ar: "شوقي" }, { en: "Hamdy", ar: "حمدي" },
  { en: "Nasser", ar: "ناصر" }, { en: "Farouk", ar: "فاروق" }, { en: "Abdelaziz", ar: "عبد العزيز" },
  { en: "Soliman", ar: "سليمان" }, { en: "Hegazy", ar: "حجازي" }, { en: "Zaki", ar: "زكي" },
  { en: "Mansour", ar: "منصور" }, { en: "Osman", ar: "عثمان" }, { en: "Badawy", ar: "بدوي" },
];

/** Named demo patients that always exist (from the product brief) */
export const FEATURED_PATIENTS: { first: LocalizedText; last: LocalizedText; gender: "male" | "female" }[] = [
  { first: { en: "Ahmed", ar: "أحمد" }, last: { en: "Mohamed", ar: "محمد" }, gender: "male" },
  { first: { en: "Sara", ar: "سارة" }, last: { en: "Hassan", ar: "حسن" }, gender: "female" },
  { first: { en: "Mahmoud", ar: "محمود" }, last: { en: "Ali", ar: "علي" }, gender: "male" },
  { first: { en: "Nour", ar: "نور" }, last: { en: "Ibrahim", ar: "إبراهيم" }, gender: "female" },
  { first: { en: "Mariam", ar: "مريم" }, last: { en: "Khaled", ar: "خالد" }, gender: "female" },
];

export const CITIES: LocalizedText[] = [
  { en: "Nasr City", ar: "مدينة نصر" }, { en: "Heliopolis", ar: "مصر الجديدة" },
  { en: "Maadi", ar: "المعادي" }, { en: "New Cairo", ar: "القاهرة الجديدة" },
  { en: "Sheikh Zayed", ar: "الشيخ زايد" }, { en: "6th of October", ar: "السادس من أكتوبر" },
  { en: "Dokki", ar: "الدقي" }, { en: "Mohandessin", ar: "المهندسين" },
  { en: "Zamalek", ar: "الزمالك" }, { en: "Shubra", ar: "شبرا" },
];

export const TAG_POOL = ["VIP", "Prefers mornings", "Anxious patient", "Returning", "Corporate", "Family plan", "Referral", "Needs reminders"];

/* ------------------------------------------------------------------ */
/* Conversation scripts                                               */
/* {first}/{firstEn} patient first name, {doctor}/{doctorEn}, {branch} */
/* ------------------------------------------------------------------ */

export interface ScriptLine {
  dir: "in" | "out";
  ar: string;
  en: string;
  attachment?: { name: string; kind: "image" | "pdf" | "audio"; sizeKb: number };
}

export interface ConversationScript {
  key: string;
  specialty: "dentistry" | "dermatology" | "orthopedics" | "general" | "any";
  subject: string;
  /** Lang the patient writes in */
  lang: "ar" | "en";
  lines: ScriptLine[];
  aiDraft: { ar: string; en: string };
}

export const SCRIPTS: ConversationScript[] = [
  {
    key: "whitening",
    specialty: "dentistry",
    subject: "Teeth whitening enquiry",
    lang: "ar",
    lines: [
      { dir: "in", ar: "السلام عليكم، عايزة أعرف تفاصيل تبييض الأسنان", en: "Hi, I'd like to know more about teeth whitening" },
      { dir: "out", ar: "وعليكم السلام يا {first}، أهلاً بحضرتك في مركز القاهرة الطبي. جلسة التبييض بالليزر بتاخد حوالي ساعة ونتيجتها بتبان من أول جلسة.", en: "Hello {firstEn}, welcome to Cairo Medical Center. Laser whitening takes about an hour and you'll see results after the first session." },
      { dir: "in", ar: "تمام، فيه مواعيد الأسبوع ده؟", en: "Great, are there any slots this week?" },
      { dir: "out", ar: "أيوه، عندنا الخميس الساعة 5 مساءً أو السبت 12 الظهر مع {doctor}.", en: "Yes, Thursday at 5 PM or Saturday at 12 PM with {doctorEn}." },
      { dir: "in", ar: "السبت مناسب ليا، بس ينفع أعرف لو فيه حساسية بعدها؟", en: "Saturday works for me, but will I have sensitivity afterwards?" },
    ],
    aiDraft: {
      ar: "ممكن يحصل حساسية بسيطة لمدة 24 لـ 48 ساعة وده طبيعي، والدكتور هيدّيكي معجون مخصوص. أأكد لحضرتك ميعاد السبت الساعة 12 الظهر؟",
      en: "Mild sensitivity for 24–48 hours is normal and the doctor will give you a special toothpaste. Shall I confirm Saturday at 12 PM for you?",
    },
  },
  {
    key: "toothache",
    specialty: "dentistry",
    subject: "Urgent tooth pain",
    lang: "ar",
    lines: [
      { dir: "in", ar: "عندي وجع جامد في ضرسي من امبارح، ينفع أجي النهارده؟", en: "I've had severe tooth pain since yesterday, can I come today?" },
      { dir: "out", ar: "سلامتك يا {first}! عندنا ميعاد طوارئ النهارده الساعة 7 مساءً في فرع {branch}. أحجزهولك؟", en: "Sorry to hear that {firstEn}! We have an emergency slot today at 7 PM at our {branchEn} branch. Shall I book it?" },
      { dir: "in", ar: "أيوه لو سمحت، والكشف بياخد قد إيه؟", en: "Yes please, how long does the consultation take?" },
      { dir: "in", ar: "ده صورة الأشعة اللي عملتها السنة اللي فاتت", en: "Here is the X-ray I had last year", attachment: { name: "xray_2025.jpg", kind: "image", sizeKb: 842 } },
    ],
    aiDraft: {
      ar: "الكشف حوالي نص ساعة، وشكراً على صورة الأشعة هتفيد الدكتور جداً. حجزتلك مبدئياً الساعة 7 مساءً، محتاج بس تأكيد الاسم بالكامل.",
      en: "The consultation takes about 30 minutes, and thanks for the X-ray — it will help the doctor. I've tentatively held 7 PM; I just need your full name to confirm.",
    },
  },
  {
    key: "implant",
    specialty: "dentistry",
    subject: "Implant treatment plan",
    lang: "ar",
    lines: [
      { dir: "in", ar: "مساء الخير، عايز أعرف خطوات زراعة الأسنان وبتاخد وقت قد إيه؟", en: "Good evening, I'd like to know the steps for dental implants and how long it takes?" },
      { dir: "out", ar: "مساء النور يا أستاذ {first}، الزراعة بتتم على مرحلتين، والعلاج كله بياخد من 3 لـ 6 شهور حسب الحالة.", en: "Good evening {firstEn}, implants are done in two stages, and the full treatment takes 3 to 6 months depending on the case." },
      { dir: "in", ar: "محتاج 3 زرعات تقريباً، ينفعوا في نفس الجلسة؟", en: "I need about 3 implants, can they be done in the same session?" },
    ],
    aiDraft: {
      ar: "في حالات كتير ينفع، بس الأفضل نحددلك كشف مع {doctor} عشان نعمل أشعة وخطة علاج كاملة. يناسبك ميعاد الأسبوع ده؟",
      en: "In many cases, yes — but it's best to book a consultation with {doctorEn} for an X-ray and a full treatment plan. Does a slot this week suit you?",
    },
  },
  {
    key: "laser",
    specialty: "dermatology",
    subject: "Laser hair removal sessions",
    lang: "en",
    lines: [
      { dir: "in", ar: "أهلاً، الليزر محتاج كام جلسة؟", en: "Hi, how many laser hair removal sessions are usually needed?" },
      { dir: "out", ar: "أهلاً {first}! أغلب الحالات بتحتاج 6 جلسات كل 4 لـ 6 أسابيع. حضرتك مهتمة بأي منطقة؟", en: "Hi {firstEn}! Most people need about 6 sessions, 4–6 weeks apart. Which area are you interested in?" },
      { dir: "in", ar: "الوش والدراعين. هل الجهاز مناسب للبشرة السمرا؟", en: "Face and arms. Is the device suitable for darker skin?" },
    ],
    aiDraft: {
      ar: "أيوه، بنستخدم جهاز Diode المناسب لكل أنواع البشرة. أول جلسة بيسبقها اختبار بسيط للبشرة. تحبي أحجزلك ميعاد مع {doctor}؟",
      en: "Yes, we use a Diode laser that suits all skin types. The first session starts with a quick patch test. Would you like me to book you with {doctorEn}?",
    },
  },
  {
    key: "botox",
    specialty: "dermatology",
    subject: "Botox availability",
    lang: "ar",
    lines: [
      { dir: "in", ar: "مساء الخير، الدكتورة متاحة إمتى للبوتوكس؟", en: "Good evening, when is the doctor available for Botox?" },
      { dir: "out", ar: "مساء النور، {doctor} متاحة الاتنين والأربع من 2 لـ 8 في فرع {branch}.", en: "Good evening, {doctorEn} is available Monday and Wednesday from 2 to 8 PM at {branchEn}." },
      { dir: "in", ar: "والجلسة بتاخد قد إيه؟ ده أول مرة أعمله", en: "And how long does a session take? It's my first time." },
    ],
    aiDraft: {
      ar: "الجلسة حوالي نص ساعة، وبما إنها أول مرة الدكتورة هتعمل تقييم قبلها. يناسبك الاتنين الساعة 4؟",
      en: "A session takes about 30 minutes. Since it's your first time, the doctor will do a short assessment first. Does Monday at 4 PM suit you?",
    },
  },
  {
    key: "acne",
    specialty: "dermatology",
    subject: "Acne consultation for daughter",
    lang: "ar",
    lines: [
      { dir: "in", ar: "بنتي عندها 16 سنة وعندها حبوب كتير في وشها، محتاجة كشف جلدية", en: "My 16-year-old daughter has a lot of acne, she needs a dermatology consultation" },
      { dir: "out", ar: "ألف سلامة عليها. عندنا مواعيد كشف جلدية بكرة مع {doctor}.", en: "We hope she feels better soon. We have dermatology slots tomorrow with {doctorEn}." },
      { dir: "in", ar: "تمام بس ياريت بعد الساعة 4 عشان المدرسة", en: "OK but preferably after 4 PM because of school" },
    ],
    aiDraft: {
      ar: "أكيد، عندنا بكرة الساعة 4:30 أو 6:00 مساءً. أي ميعاد يناسبكم؟",
      en: "Of course, we have 4:30 PM or 6:00 PM tomorrow. Which one works for you?",
    },
  },
  {
    key: "knee",
    specialty: "orthopedics",
    subject: "Knee injection for father",
    lang: "ar",
    lines: [
      { dir: "in", ar: "والدي عنده خشونة في الركبة، الدكتور بيعمل حقن؟", en: "My father has knee osteoarthritis, does the doctor do injections?" },
      { dir: "out", ar: "أيوه، {doctor} بيعمل حقن البلازما والهيالورونيك. محتاجين كشف الأول عشان نحدد الأنسب.", en: "Yes, {doctorEn} performs PRP and hyaluronic injections. A consultation is needed first to choose the right one." },
      { dir: "in", ar: "ده تقرير الرنين بتاعه", en: "Here's his MRI report", attachment: { name: "MRI_knee_report.pdf", kind: "pdf", sizeKb: 1240 } },
      { dir: "in", ar: "هو مش بيقدر يطلع سلالم كتير، فيه أسانسير في الفرع؟", en: "He can't climb many stairs, is there an elevator at the branch?" },
    ],
    aiDraft: {
      ar: "أيوه فرع {branch} فيه أسانسير ومدخل مناسب لكبار السن. استلمنا التقرير وهنعرضه على الدكتور. أحجزلكم كشف إمتى؟",
      en: "Yes, our {branchEn} branch has an elevator and step-free access. We received the report and will share it with the doctor. When should I book the consultation?",
    },
  },
  {
    key: "physio",
    specialty: "orthopedics",
    subject: "Post-ACL physiotherapy",
    lang: "ar",
    lines: [
      { dir: "in", ar: "محتاج جلسات علاج طبيعي بعد عملية الرباط الصليبي", en: "I need physiotherapy sessions after ACL surgery" },
      { dir: "out", ar: "حمد الله على السلامة يا {first}. البرنامج المعتاد 10 جلسات، مرتين في الأسبوع.", en: "Glad you're recovering {firstEn}. The usual programme is 10 sessions, twice a week." },
      { dir: "in", ar: "ممكن الجلسات تبقى الصبح بدري؟", en: "Can the sessions be early in the morning?" },
    ],
    aiDraft: {
      ar: "أول ميعاد عندنا الساعة 10 الصبح من السبت للخميس. تحب نبدأ البرنامج من الأسبوع ده؟",
      en: "Our earliest slot is 10 AM, Saturday to Thursday. Would you like to start the programme this week?",
    },
  },
  {
    key: "corporate",
    specialty: "general",
    subject: "Corporate check-up package",
    lang: "en",
    lines: [
      { dir: "in", ar: "مرحباً، عايز أحجز كشف عام لموظفين الشركة، عندكم باقات للشركات؟", en: "Hello, I'd like to book general check-ups for our company employees, do you offer corporate packages?" },
      { dir: "out", ar: "أهلاً {first}! أيوه عندنا باقات للشركات بتبدأ من 10 موظفين. عددكم كام تقريباً؟", en: "Hi {firstEn}! Yes, we have corporate packages starting from 10 employees. Roughly how many people?" },
      { dir: "in", ar: "حوالي 25 موظف، وياريت يكون في فرع الشيخ زايد", en: "Around 25 employees, preferably at the Sheikh Zayed branch" },
    ],
    aiDraft: {
      ar: "ممتاز، نقدر نخصص يوم كامل لـ 25 موظف في فرع الشيخ زايد. هبعتلك جدول مقترح على الإيميل، ممكن الإيميل بتاع حضرتك؟",
      en: "Great — we can reserve a full day for 25 employees at our Sheikh Zayed branch. I'll send a proposed schedule by email; could you share your email address?",
    },
  },
  {
    key: "confirm",
    specialty: "any",
    subject: "Appointment confirmation",
    lang: "ar",
    lines: [
      { dir: "out", ar: "تذكير: ميعادك بكرة مع {doctor} في فرع {branch}. تقدر تأكد الحضور؟", en: "Reminder: your appointment is tomorrow with {doctorEn} at {branchEn}. Can you confirm attendance?" },
      { dir: "in", ar: "أيوه إن شاء الله، بس ممكن أتأخر ربع ساعة", en: "Yes, God willing, but I might be 15 minutes late" },
    ],
    aiDraft: {
      ar: "تمام يا {first}، هنبلغ الدكتور. لو هتتأخر أكتر من ربع ساعة ياريت تبلغنا عشان نظبط الميعاد.",
      en: "Noted {firstEn}, we'll let the doctor know. If you'll be more than 15 minutes late, please tell us so we can adjust.",
    },
  },
  {
    key: "post_visit",
    specialty: "any",
    subject: "Post-visit follow-up",
    lang: "ar",
    lines: [
      { dir: "out", ar: "أهلاً {first}، بنطمن على حضرتك بعد الزيارة. فيه أي ألم أو استفسار؟", en: "Hi {firstEn}, we're checking in after your visit. Any pain or questions?" },
      { dir: "in", ar: "الحمد لله تمام، شكراً على المتابعة. إمتى ميعاد المتابعة الجاي؟", en: "All good, thanks for following up. When is my next follow-up?" },
    ],
    aiDraft: {
      ar: "الحمد لله على السلامة! الدكتور طالب متابعة بعد أسبوعين. أحجزلك ميعاد في نفس الفرع؟",
      en: "Glad to hear it! The doctor recommended a follow-up in two weeks. Shall I book it at the same branch?",
    },
  },
  {
    key: "reschedule",
    specialty: "any",
    subject: "Reschedule request",
    lang: "ar",
    lines: [
      { dir: "in", ar: "معلش ممكن أأجل ميعاد بكرة؟ عندي ظرف طارئ", en: "Sorry, can I postpone tomorrow's appointment? Something urgent came up" },
      { dir: "out", ar: "ولا يهمك يا {first}، تحب نخليه إمتى؟", en: "No problem {firstEn}, when would you like to move it to?" },
      { dir: "in", ar: "يوم الأحد أي وقت بعد العصر", en: "Sunday, any time in the afternoon" },
    ],
    aiDraft: {
      ar: "متاح يوم الأحد الساعة 4:00 أو 5:30 مساءً مع {doctor}. أثبتلك أنهي ميعاد؟",
      en: "Sunday is available at 4:00 PM or 5:30 PM with {doctorEn}. Which one should I lock in?",
    },
  },
  {
    key: "hydrafacial",
    specialty: "dermatology",
    subject: "HydraFacial before wedding",
    lang: "ar",
    lines: [
      { dir: "in", ar: "فرحي بعد 3 أسابيع وعايزة أعمل هيدرافيشيال، أبدأ إمتى؟", en: "My wedding is in 3 weeks and I want a HydraFacial, when should I start?" },
      { dir: "out", ar: "ألف مبروك يا {first}! الأفضل جلستين، واحدة دلوقتي وواحدة قبل الفرح بأسبوع.", en: "Congratulations {firstEn}! Two sessions are best — one now and one a week before the wedding." },
      { dir: "in", ar: "حلو جداً، والجلسة بتاخد قد إيه؟", en: "Sounds great, how long does each session take?" },
    ],
    aiDraft: {
      ar: "الجلسة حوالي ساعة، وبنحجز الجلستين مع بعض عشان نضمن المواعيد قبل الفرح. أحجزلك أول جلسة الأسبوع ده؟",
      en: "Each session takes about an hour, and we can book both now to secure the dates before the wedding. Shall I book the first one this week?",
    },
  },
];

/* ------------------------------------------------------------------ */
/* Notes & documents                                                  */
/* ------------------------------------------------------------------ */

export const NOTE_POOL = [
  "Prefers WhatsApp over calls. Best time to reach: after 6 PM.",
  "Asked for a written treatment plan before the next visit.",
  "Sensitive to pain, please schedule longer appointment slot.",
  "Referred by an existing patient. Thank the referrer.",
  "Comparing with another clinic for implants — follow up after consultation.",
  "Allergic to penicillin — flagged to doctor.",
  "Wants appointments at Maadi branch only.",
  "Corporate client — coordinate bookings with the company HR contact.",
  "بتفضل المواعيد يوم السبت الصبح.",
  "طلب خطة العلاج مكتوبة قبل الحجز.",
];

export const DOC_POOL: Record<string, { name: string; kind: "xray" | "lab" | "prescription" | "report" | "consent" }[]> = {
  dentistry: [
    { name: "Panoramic X-ray.pdf", kind: "xray" },
    { name: "Treatment plan.pdf", kind: "report" },
    { name: "Prescription.pdf", kind: "prescription" },
    { name: "Implant consent form.pdf", kind: "consent" },
  ],
  dermatology: [
    { name: "Skin assessment.pdf", kind: "report" },
    { name: "Botox consent form.pdf", kind: "consent" },
    { name: "Prescription.pdf", kind: "prescription" },
    { name: "Hormone panel.pdf", kind: "lab" },
  ],
  orthopedics: [
    { name: "MRI knee report.pdf", kind: "report" },
    { name: "X-ray left knee.pdf", kind: "xray" },
    { name: "Physio program.pdf", kind: "report" },
    { name: "Vitamin D test.pdf", kind: "lab" },
  ],
  general: [
    { name: "CBC results.pdf", kind: "lab" },
    { name: "Lipid profile.pdf", kind: "lab" },
    { name: "Check-up summary.pdf", kind: "report" },
  ],
};
