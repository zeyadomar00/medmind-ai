from django.contrib import admin
from django.urls import include, path

admin.site.site_header = "MedMind AI — Admin"
admin.site.site_title = "MedMind AI"

urlpatterns = [
    path("admin/", admin.site.urls),
    # Versioned API. New clients should use /api/v1/; /api/ stays as an alias of v1
    # so the existing web app keeps working. A breaking change ships as /api/v2/.
    path("api/v1/", include(("crm.api.urls", "crm"), namespace="v1")),
    path("api/", include("crm.api.urls")),
]
