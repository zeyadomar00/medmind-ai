"""
First-time setup of an empty production database: clinic profile, first branch, owner account.

    python manage.py bootstrap_clinic --clinic-en "Nile Dental" --clinic-ar "نايل لطب الأسنان" \
        --branch-en "Main branch" --branch-ar "الفرع الرئيسي" \
        --owner-en "Dr. Hany Said" --owner-ar "د. هاني سعيد" --owner-email owner@clinic.example [--print-link]

No password is typed or stored here: the owner gets a one-time "set your password" link by e-mail
(or printed with --print-link when e-mail isn't configured yet — run it on the server only).
Refuses to run if any staff member already exists, so it can't overwrite a live clinic.
"""
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.tokens import default_token_generator
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email
from django.db import transaction
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode

from crm import models as m
from crm.api.views_auth import send_password_email
from crm.services import clinic_settings
from crm.services.audit import audit


class Command(BaseCommand):
    help = "Create the clinic profile, first branch and owner account on an empty database."

    def add_arguments(self, p):
        for name in ("clinic-en", "clinic-ar", "branch-en", "branch-ar", "owner-en", "owner-ar", "owner-email"):
            p.add_argument(f"--{name}", required=True)
        p.add_argument("--phone", default="")
        p.add_argument("--print-link", action="store_true", help="print the set-password link instead of only e-mailing it")

    def handle(self, *args, **o):
        if m.Staff.objects.exists():
            raise CommandError("This database already has staff accounts. bootstrap_clinic only runs on an empty clinic.")
        email = o["owner_email"].strip().lower()
        try:
            validate_email(email)
        except Exception:
            raise CommandError("--owner-email is not a valid e-mail address.")
        with transaction.atomic():
            cs = m.ClinicSettings.load()
            config = dict(cs.config or {})
            config["profile"] = clinic_settings.validate("profile", {
                "name": {"en": o["clinic_en"], "ar": o["clinic_ar"]}, "phone": o["phone"], "email": email, "website": "", "address": {"en": "", "ar": ""},
            })
            cs.config = config
            cs.save()
            branch = m.Branch.objects.create(name_en=o["branch_en"][:120], name_ar=o["branch_ar"][:120], phone=o["phone"][:32])
            owner = m.Staff.objects.create(name_en=o["owner_en"][:120], name_ar=o["owner_ar"][:120], role="owner", email=email, branch=branch, avatar_hue=210)
            User = get_user_model()
            user = User.objects.create(username=email, email=email, first_name=o["owner_en"].split(" ")[0][:150], is_staff=True)
            user.set_unusable_password()
            user.save()
            owner.user = user
            owner.save(update_fields=["user"])
            audit(None, "staff_created", owner, actor_email="bootstrap_clinic", role="owner", via="bootstrap_clinic")

        send_password_email(user, invite=True)
        self.stdout.write(self.style.SUCCESS(f"Clinic created: branch {branch.id}, owner {owner.id} ({email}). Invite e-mail sent."))
        if o["print_link"]:
            uid = urlsafe_base64_encode(force_bytes(user.pk))
            token = default_token_generator.make_token(user)
            self.stdout.write(f"Set-password link (one use, expires in {settings.PASSWORD_RESET_TIMEOUT // 3600} h):")
            self.stdout.write(f"{settings.FRONTEND_URL}/reset-password?uid={uid}&token={token}")
