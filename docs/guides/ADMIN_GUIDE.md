# Admin Guide — clinic owner and managers

For the **owner** and **managers** who set up and run MedMind AI for the clinic. (Server operations are in `docs/production/17_OPERATIONS_GUIDE.md`.)

## 1. First sign-in
1. Open the invite e-mail ("You're invited to MedMind AI"), then **Set your password**. The link works once and expires in 24 hours.
2. Sign in at `https://<your app address>/login` with your e-mail.
3. Switch the language from the top bar (**ع / EN**). Every screen works in Arabic (right-to-left) and English.

## 2. Set up the clinic (in this order)
| Step | Where | Notes |
| --- | --- | --- |
| Clinic profile | Settings → Clinic | name (Arabic and English), phone, e-mail, address |
| Opening hours | Settings → Hours | per weekday; Friday off by default |
| Booking rules | Settings → Booking | slot length, minimum notice, buffer between visits |
| Branches | Settings → Branches | name, address and phone for each branch |
| Services | Settings → Services | name, specialty, duration (15–180 min) |
| Team | Team → Add member | name, role, branch, e-mail, then **Invite**. Doctors also get a specialty |
| Doctor schedules | Team → doctor → Schedule | working days, hours and break per branch; time off for holidays |
| Pipeline and CRM rules | Settings → Pipeline / CRM | stale days, auto-assign (round robin), follow-up hours |
| AI Receptionist | AI Receptionist | languages, tone, FAQs. It drafts only; staff approve every reply |
| Automations | Automations | start from the templates; check **Runs** after a day |

## 3. Roles
| Role | Sees | Can |
| --- | --- | --- |
| Owner | all branches | everything, including the owner account and settings |
| Manager | all branches | team, settings, schedules, analytics, AI analyst, automations |
| Receptionist / Coordinator | **own branch** | leads, patients, appointments, inbox, tasks; approve AI replies |
| Doctor | own appointments and patients | view schedule and patient records; no settings |

People in another branch cannot open your branch's patients or conversations.

## 4. Staff changes
- **New employee:** Team → Add → Invite. Never share passwords.
- **Leaver:** Team → member → **Deactivate** on the same day. Their history stays; they can no longer sign in.
- **Forgotten password:** the employee uses **Forgot password** on the sign-in page. The link goes to their e-mail.
- **Locked out** after repeated wrong passwords: wait 15 minutes or use Forgot password.

## 5. Channels
WhatsApp, Messenger, Instagram and SMS need the clinic's own business accounts; follow `docs/production/12_WHATSAPP_SETUP.md`. Until a channel is connected, replies on it can't be sent. In the pilot, a channel shows **not connected** and nothing is sent.

## 6. Reports
- **Analytics:** dashboards per branch and period.
- **AI Analyst:** ask in Arabic or English ("مين أكتر دكتور عنده غياب؟"). Answers show the data source.
  - **Facts** come from the database.
  - **Insights** and **recommendations** are suggestions.
  - Financial questions are out of scope.

## 7. Health and audit
- **System status** (managers): `/api/v1/system/status/`. Your IT contact also receives alert e-mails.
- **Audit log:** who created, changed or deleted what, and when. Review it when something looks wrong.

## 8. Patient data rules
- Collect consent at intake: data processing, with **explicit** consent for health data, and a separate opt-in for marketing messages.
- Don't paste patient data into WhatsApp groups, e-mails or screenshots.
- Use real patient data only after the go-live approval (pilot guide, doc 20).
