import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search } from "lucide-react";

const Section = ({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) => (
  <div className="space-y-5">
    <div>
      <h1 className="text-2xl font-bold">{title}</h1>
      {sub && <p className="text-sm text-white/60">{sub}</p>}
    </div>
    {children}
  </div>
);

const Panel = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`rounded-lg border border-white/10 bg-white/[0.03] p-5 ${className}`}>{children}</div>
);

export function AdminUsers() {
  const rows: { e: string; role: string; status: string; joined: string }[] = [];
  return (
    <Section title="Users" sub="Manage roles, status and access.">
      <Panel>
        <div className="flex items-center gap-2 mb-4">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
            <Input placeholder="Search users…" className="pl-9 bg-white/5 border-white/10 text-white placeholder:text-white/40" />
          </div>
          <Button variant="outline" className="border-white/15 bg-transparent text-white hover:bg-white/5 hover:text-white">Filter</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-white/50 text-left">
              <tr><th className="pb-3 font-medium">Email</th><th className="pb-3 font-medium">Role</th><th className="pb-3 font-medium">Status</th><th className="pb-3 font-medium">Joined</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.e} className="border-t border-white/5">
                  <td className="py-3">{r.e}</td>
                  <td className="py-3"><Badge className={r.role === "superadmin" ? "bg-brand text-brand-foreground hover:bg-brand" : "bg-white/10 text-white hover:bg-white/10"}>{r.role}</Badge></td>
                  <td className="py-3"><Badge variant="outline" className={r.status === "active" ? "border-success/40 text-success" : "border-destructive/40 text-destructive"}>{r.status}</Badge></td>
                  <td className="py-3 text-white/60">{r.joined}</td>
                  <td className="py-3 text-right"><Button variant="ghost" size="sm" className="text-white/70 hover:text-white hover:bg-white/5">View</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </Section>
  );
}

export function AdminProducts() {
  return (
    <Section title="Products" sub="Synced products from TireConnect — featured controls.">
      <div className="grid gap-4 sm:grid-cols-3">
        <Panel><div className="text-xs uppercase text-white/50">Tire SKUs</div><div className="mt-2 text-2xl font-bold">—</div></Panel>
        <Panel><div className="text-xs uppercase text-white/50">Active rebates</div><div className="mt-2 text-2xl font-bold">—</div></Panel>
        <Panel><div className="text-xs uppercase text-white/50">Featured</div><div className="mt-2 text-2xl font-bold">—</div></Panel>
      </div>
      <Panel>Product management UI scaffold — connect TireConnect catalog endpoints to populate.</Panel>
    </Section>
  );
}

export function AdminOrders() {
  return (
    <Section title="Orders" sub="Recent orders across all customers.">
      <Panel>Orders table scaffold — wire to your order system to populate.</Panel>
    </Section>
  );
}

export function AdminAnalytics() {
  return (
    <Section title="Search analytics" sub="What drivers are searching for.">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel><h3 className="font-semibold mb-3">Top searched vehicles</h3><p className="text-sm text-white/40">Connect analytics API to populate.</p></Panel>
        <Panel><h3 className="font-semibold mb-3">Top tire sizes</h3><p className="text-sm text-white/40">Connect analytics API to populate.</p></Panel>
      </div>
    </Section>
  );
}

export function AdminApi() {
  return (
    <Section title="API monitoring" sub="TireConnect endpoints health.">
      <Panel><p className="text-sm text-white/40">Connect monitoring API to display endpoint health and latency.</p></Panel>
    </Section>
  );
}

export function AdminContent() {
  return (
    <Section title="Content" sub="Manage homepage and site content blocks.">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel><h3 className="font-semibold mb-3">Homepage sections</h3><ul className="space-y-2 text-sm text-white/75">{["Hero banner","Featured products","Offers","Testimonials","FAQ"].map((s)=><li key={s} className="flex justify-between border-b border-white/5 pb-2 last:border-0"><span>{s}</span><Button size="sm" variant="ghost" className="h-7 text-white/70 hover:text-white hover:bg-white/5">Edit</Button></li>)}</ul></Panel>
        <Panel><h3 className="font-semibold mb-3">FAQ blocks</h3><div className="text-sm text-white/60">Manage FAQ groups and entries.</div></Panel>
      </div>
    </Section>
  );
}

export function AdminSettings() {
  return (
    <Section title="Settings" sub="Platform-wide configuration.">
      <Panel>Feature flags, maintenance mode and role access scaffold.</Panel>
    </Section>
  );
}
