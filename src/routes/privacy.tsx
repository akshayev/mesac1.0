import { createFileRoute } from "@tanstack/react-router";
import { Layout } from "@/components/Layout";
import { PageHero } from "@/components/PageHero";
import { Reveal } from "@/components/Reveal";
import { Paragraphs } from "@/components/Paragraphs";
import { usePageText, useSettings } from "@/data/site";
import { pageHead } from "@/lib/seo";
import { CONSENT_TEXT } from "@/shared/consent";

export const Route = createFileRoute("/privacy")({
  head: () =>
    pageHead({
      title: "Privacy — MESAC CUSAT",
      description:
        "What the MESAC website collects and publishes: nothing from ordinary visitors, and alumni details only with consent.",
      path: "/privacy",
    }),
  component: PrivacyPage,
});

export function PrivacyPage() {
  const { contactEmail } = useSettings();
  // Extra notes an admin can add (privacy_body, max 6000 characters, plain text). The fixed sections
  // below stay in the code because they must match what the site really does.
  const extra = usePageText()("privacy_body");
  const items: Array<{ title: string; body: string }> = [
    {
      title: "What we collect",
      body: "Nothing from ordinary visitors: no accounts, analytics or advertising. The only form is the optional Alumni Connect form.",
    },
    {
      title: "Alumni details",
      body: `Alumni appear only with their written consent, given to the committee or on the Alumni Connect form (when open), where they tick: “${CONSENT_TEXT}” We record which wording and when. A form entry stays private until a committee member confirms it with you and approves it; rejected entries are erased, unreviewed ones after 30 days. The form uses Cloudflare Turnstile against spam and keeps a salted hash of your network address until review.`,
    },
    {
      title: "Removal",
      body: `To be removed or corrected, see /alumni/remove or email ${contactEmail}. We act within 48 hours. Erased details leave the live site and database at once, but may remain in database restore points for up to 7 days and in encrypted backups for up to 30 days.`,
    },
    {
      title: "Committee sign-in",
      body: "Committee members sign in through Cloudflare Access with an emailed code. We log which account changed what, never the values.",
    },
    {
      title: "Hosting and Google",
      body: "Cloudflare serves the site and keeps standard logs (IP address, page, time). Papers open in Google Drive's viewer and the contact page embeds a Google Map, under Google's privacy policy.",
    },
    {
      title: "On your device",
      body: "Your browser may keep a theme preference; the GPA calculator runs only in your browser.",
    },
    {
      title: "Contact",
      body: 'The archive\'s "Report a problem" link opens a Google Form or an email; we use what you send only to fix the problem or reply.',
    },
  ];

  return (
    <Layout>
      <PageHero
        variant="academic"
        eyebrow="Website Information"
        title={
          <>
            <span className="italic text-gold">Privacy</span>
          </>
        }
        subtitle="What this website does, and does not, collect."
      />

      <section className="py-16 sm:py-24 bg-background text-foreground">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 space-y-6">
          {items.map((item, i) => (
            <Reveal key={item.title} delay={i * 40}>
              <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
                <h2 className="font-display text-lg font-bold text-foreground">{item.title}</h2>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{item.body}</p>
              </div>
            </Reveal>
          ))}
          {extra && (
            <Reveal delay={items.length * 40}>
              <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
                <h2 className="font-display text-lg font-bold text-foreground">More information</h2>
                <div className="mt-2 space-y-3">
                  <Paragraphs
                    text={extra}
                    className="text-sm text-muted-foreground leading-relaxed"
                  />
                </div>
              </div>
            </Reveal>
          )}
          <p className="text-center text-sm text-muted-foreground">
            Questions? Email{" "}
            <a href={`mailto:${contactEmail}`} className="text-gold underline">
              {contactEmail}
            </a>
            .
          </p>
        </div>
      </section>
    </Layout>
  );
}
