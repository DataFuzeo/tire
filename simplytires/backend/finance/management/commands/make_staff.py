from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = "Grant or revoke staff (loan portal) access for a user by email."

    def add_arguments(self, parser):
        parser.add_argument("email", help="Email of the user to update.")
        parser.add_argument(
            "--remove",
            action="store_true",
            help="Revoke staff access instead of granting it.",
        )
        parser.add_argument(
            "--superuser",
            action="store_true",
            help="Also grant (or with --remove, revoke) superuser access.",
        )

    def handle(self, *args, **options):
        email = str(options["email"]).strip()
        if not email:
            raise CommandError("An email is required.")

        remove = bool(options["remove"])
        also_superuser = bool(options["superuser"])

        user_model = get_user_model()
        username_field = user_model.USERNAME_FIELD

        user = (
            user_model.objects.filter(email__iexact=email).first()
            or user_model.objects.filter(**{f"{username_field}__iexact": email}).first()
        )
        if not user:
            raise CommandError(f"No user found with email {email}.")

        grant = not remove
        user.is_staff = grant
        if also_superuser:
            user.is_superuser = grant

        update_fields = ["is_staff"]
        if also_superuser:
            update_fields.append("is_superuser")
        user.save(update_fields=update_fields)

        action = "Granted" if grant else "Revoked"
        role = "superuser + staff" if also_superuser else "staff"
        self.stdout.write(
            self.style.SUCCESS(f"{action} {role} access for {user.email or email}.")
        )
