import { useState } from "react";
import Breadcrumbs from "@/components/common/Breadcrumbs";
import { useLanguage } from "@/context/LanguageContext";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Mail, MapPin, Clock } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { useScrollReveal } from "@/hooks/use-scroll-reveal";

const schema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(255),
  phone: z.string().trim().min(7).max(25),
  serviceNeeded: z.string().trim().min(1),
  vehicle: z.string().trim().max(120).optional(),
  message: z.string().trim().min(5).max(1000),
});

export default function Contact() {
  const { language, t } = useLanguage();
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    serviceNeeded: "",
    vehicle: "",
    message: "",
  });
  const gridRef = useScrollReveal<HTMLDivElement>();

  const serviceOptions = [
    { en: "Tire Installation", fr: "Installation de pneus" },
    { en: "Seasonal Tire Changeover", fr: "Changement saisonnier" },
    { en: "Wheel Alignment", fr: "Alignement" },
    { en: "Tire Repair", fr: "Reparation de pneu" },
    { en: "Wheel Balancing", fr: "Balancement" },
    { en: "General Question", fr: "Question generale" },
  ];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = schema.safeParse(form);
    if (!r.success) return toast.error(t("Please fill all fields correctly", "Veuillez remplir correctement tous les champs"));
    toast.success(t("Message sent - we'll be in touch.", "Message envoye - nous vous repondrons rapidement."));
    setForm({
      firstName: "",
      lastName: "",
      email: "",
      phone: "",
      serviceNeeded: "",
      vehicle: "",
      message: "",
    });
  };

  const selectedServiceLabel = () => {
    const match = serviceOptions.find((option) => option.en === form.serviceNeeded || option.fr === form.serviceNeeded);
    if (!match) return form.serviceNeeded;
    return language === "fr" ? match.fr : match.en;
  };

  return (
    <div className="container-page py-10">
      <Breadcrumbs items={[{ label: t("Contact", "Contact") }]} />
      <div ref={gridRef} className="mt-6 grid gap-8 lg:grid-cols-12 stagger">
        <div className="lg:col-span-7">
          <h1 className="text-3xl font-bold sm:text-4xl">
            {t("Book a Service", "Prendre rendez-vous")}
            <br />
            {t("or Ask a Question", "ou poser une question")}
          </h1>
          <p className="mt-2 text-muted-foreground">
            {t("Fill out the form below and our team will get back to you within 1 business day.", "Remplissez le formulaire ci-dessous et notre equipe vous repondra dans un delai d'un jour ouvrable.")}
          </p>
          <Card className="mt-6 p-6">
            <form onSubmit={submit} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="firstName">{t("First Name", "Prenom")}</Label>
                  <Input
                    id="firstName"
                    placeholder="John"
                    value={form.firstName}
                    onChange={(e) =>
                      setForm({ ...form, firstName: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="lastName">{t("Last Name", "Nom")}</Label>
                  <Input
                    id="lastName"
                    placeholder="Smith"
                    value={form.lastName}
                    onChange={(e) =>
                      setForm({ ...form, lastName: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="email">{t("Email Address", "Adresse courriel")}</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="john@example.com"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="phone">{t("Phone Number", "Numero de telephone")}</Label>
                  <Input
                    id="phone"
                    type="tel"
                    placeholder="(416) 000-0000"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="serviceNeeded">{t("Service Needed", "Service requis")}</Label>
                <Select
                  value={selectedServiceLabel()}
                  onValueChange={(value) =>
                    setForm({ ...form, serviceNeeded: value })
                  }
                >
                  <SelectTrigger id="serviceNeeded">
                    <SelectValue placeholder={t("Select a service...", "Selectionnez un service...")} />
                  </SelectTrigger>
                  <SelectContent>
                    {serviceOptions.map((option) => {
                      const label = language === "fr" ? option.fr : option.en;
                      return (
                        <SelectItem key={option.en} value={label}>
                          {label}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vehicle">{t("Your Vehicle", "Votre vehicule")}</Label>
                <Input
                  id="vehicle"
                  placeholder={t("e.g. 2022 Toyota RAV4 XLE", "ex. 2022 Toyota RAV4 XLE")}
                  value={form.vehicle}
                  onChange={(e) => setForm({ ...form, vehicle: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="message">{t("Message", "Message")}</Label>
                <Textarea
                  id="message"
                  rows={5}
                  placeholder={t("Tell us what you need. Include tire size if known (e.g. 225/45R18)...", "Dites-nous ce dont vous avez besoin. Incluez la dimension si vous la connaissez (ex. 225/45R18)...")}
                  value={form.message}
                  onChange={(e) => setForm({ ...form, message: e.target.value })}
                />
              </div>
              <Button type="submit">{t("Send Message", "Envoyer")}</Button>
            </form>
          </Card>
        </div>
        <div className="lg:col-span-5 space-y-3">
          {[
            { i: Mail, t: "support@simplytires.com", s: t("We reply within 1 business day", "Reponse en 1 jour ouvrable") },
            { i: MapPin, t: "Detroit - Dallas - Phoenix", s: t("Regional warehouses", "Entrepots regionaux") },
            { i: Clock, t: t("Mon-Sat 8am-8pm CT", "Lun-Sam 8h-20h"), s: t("Sunday 10am-4pm", "Dimanche 10h-16h") },
          ].map(({ i: I, t: title, s }) => (
            <Card key={title} className="p-5 flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-brand/10 text-brand"><I className="h-5 w-5" /></div>
              <div><div className="font-semibold">{title}</div><div className="text-sm text-muted-foreground">{s}</div></div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
