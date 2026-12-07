import { useCallback, useEffect, useState } from "react";

type TermsOfUseProps = {
  open: boolean;
  onClose: () => void;
};

const permittedUses = [
  {
    title: "Fictional Reviews and Creative Content",
    text: "Creating imaginary or fictional reviews strictly for entertainment, creative writing, demonstrations, simulations, and other lawful and promotional purposes. Such activities must not be used with fraudulent intentions, to scam anyone, or obtain goods and services through false representations or without genuine payment.",
  },
  {
    title: "Document Error Correction",
    text: "Correcting spelling mistakes, grammatical errors, formatting issues, and other inaccuracies in documents for legitimate and non-fraudulent purposes. This must not be used to facilitate fraud, scamming, or the unlawful acquisition of goods and services.",
  },
  {
    title: "Imaginary Art and Creative Projects",
    text: "Creating fictional artwork, imaginary scenarios, visual concepts, and other creative materials for lawful purposes. Such creations must not be used for fraud, impersonation, blackmail, scamming, or obtaining goods or services through false representations.",
  },
  {
    title: "Personal Document Corrections",
    text: "Editing, correcting, or improving documents that lawfully belong to you or that you are expressly authorized to modify. Such modifications must not be used to falsify information, commit fraud, scam anyone, or obtain goods and services through deception or without genuine payment.",
  },
  {
    title: "Educational and Demonstration Purposes",
    text: "Using AI-generated content for legitimate educational, research, training, and demonstration activities, provided such activities are not intended to facilitate fraud, scamming, or the unlawful acquisition of goods and services.",
  },
];

const prohibitedUses = [
  {
    title: "Fake Payment Evidence",
    text: "Creating, modifying, or generating fake payment receipts, transaction confirmations, bank statements, or other financial evidence intended to misrepresent payments for goods or services.",
  },
  {
    title: "Fraudulent Document Creation",
    text: "Creating, altering, or manipulating official documents, certificates, identification documents, or records for fraudulent purposes.",
  },
  {
    title: "Fraud, Scamming and Extortion",
    text: "Using AI-generated content to commit fraud, scam individuals, obtain goods or services without genuine payment, blackmail, or extort another person.",
  },
  {
    title: "Image Abuse and Misrepresentation",
    text: "Manipulating or using another person's image without lawful authorization for harassment, impersonation, blackmail, defamation, or other abusive purposes.",
  },
  {
    title: "Document Defamation or Tampering",
    text: "Manipulating another person's documents with the intention of damaging their reputation, falsifying information, or causing financial, legal, or personal harm.",
  },
  {
    title: "Unauthorized Document Modification",
    text: "Editing, manipulating, or using stolen documents, or documents belonging to another person, without lawful ownership, consent, or authorization.",
  },
  {
    title: "Identity Misuse",
    text: "Using another person's identity, personal information, credentials, or official records without proper authorization.",
  },
  {
    title: "Unlawful Activities",
    text: "Using our platform in any manner that violates applicable laws, regulations, or the rights of other individuals or organizations.",
  },
];

function TermsOfUse({ open, onClose }: TermsOfUseProps) {
  const [closing, setClosing] = useState(false);
  const closeWithZoom = useCallback(() => {
    setClosing(true);
    window.setTimeout(onClose, 180);
  }, [onClose]);

  useEffect(() => {
    if (open) setClosing(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeWithZoom();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closeWithZoom, open]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-[#18302b]/65 p-4 backdrop-blur-sm transition-opacity duration-200 motion-reduce:transition-none ${
        closing ? "opacity-0" : "opacity-100"
      }`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeWithZoom();
      }}
    >
      <section
        aria-labelledby="terms-title"
        aria-modal="true"
        className={`flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-[#fbfaf7] shadow-2xl transition duration-200 ease-out motion-reduce:transition-none ${
          closing ? "scale-90 opacity-0" : "scale-100 opacity-100"
        }`}
        role="dialog"
      >
        <header className="flex items-start justify-between gap-6 border-b border-[#18302b]/10 bg-[#efffbf] px-5 py-5 sm:px-7">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.15em] text-[#18302b]/55">
              Legal agreement
            </p>
            <h2 className="mt-1 text-xl font-bold tracking-[-0.03em] sm:text-2xl" id="terms-title">
              Terms of Use, Legal Compliance &amp; Acceptable Use Policy
            </h2>
            <p className="mt-2 text-xs font-semibold text-[#18302b]/55">
              Effective date: 7 December 2026
            </p>
          </div>
          <button
            aria-label="Close terms of use"
            className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[#18302b]/15 bg-white text-xl leading-none transition hover:border-[#18302b]/40"
            onClick={closeWithZoom}
            type="button"
          >
            ×
          </button>
        </header>

        <article className="overflow-y-auto px-5 py-6 text-sm leading-6 text-[#18302b]/80 sm:px-7">
          <div className="rounded-2xl border border-[#18302b]/10 bg-white p-4">
            <p>
              <strong>Email Support:</strong> websitetoappinnovations@gmail.com
            </p>
            <p>
              <strong>Snapchat:</strong> imaginarywords
            </p>
          </div>

          <p className="mt-5">
            Welcome to our platform. By accessing, registering for, or using our services, you agree
            to comply with the following Terms of Use and Acceptable Use Policy. These terms are
            established to encourage responsible AI usage, protect individuals and businesses, and
            prevent fraudulent or unlawful activities.
          </p>

          <h3 className="mt-7 text-base font-bold text-[#18302b]">
            1. Permitted Use of Our Services
          </h3>
          <p className="mt-2">
            Our AI-powered services are intended for legitimate, lawful, and responsible purposes,
            including but not limited to:
          </p>
          <ol className="mt-3 list-decimal space-y-3 pl-5">
            {permittedUses.map((item) => (
              <li key={item.title}>
                <strong>{item.title}:</strong> {item.text}
              </li>
            ))}
          </ol>
          <p className="mt-4">
            All permitted uses are strictly subject to applicable laws and must not be undertaken
            with fraudulent, deceptive, or malicious intentions.
          </p>

          <h3 className="mt-7 text-base font-bold text-[#18302b]">2. Prohibited Activities</h3>
          <p className="mt-2">
            Users are strictly prohibited from using our services for fraudulent, deceptive,
            abusive, or unlawful activities, including but not limited to:
          </p>
          <ol className="mt-3 list-decimal space-y-3 pl-5" start={6}>
            {prohibitedUses.map((item) => (
              <li key={item.title}>
                <strong>{item.title}:</strong> {item.text}
              </li>
            ))}
          </ol>

          <h3 className="mt-7 text-base font-bold text-[#18302b]">
            3. User Responsibility and Traceability
          </h3>
          <ol className="mt-3 list-decimal space-y-3 pl-5" start={14}>
            <li>
              Every user is responsible for the content they upload, generate, edit, or distribute
              through our platform.
            </li>
            <li>
              We may maintain relevant usage records, transaction records, and associated account or
              payer information, where applicable, to support accountability, security, abuse
              prevention, and the investigation of suspected misuse.
            </li>
            <li>
              Where legally permitted, relevant records may be disclosed to appropriate authorities
              in response to valid legal requests or investigations.
            </li>
            <li>
              Users remain responsible for ensuring that their use of AI-generated or modified
              content complies with applicable laws and does not infringe on the rights of others.
            </li>
            <li>
              Payment for access to our services does not grant permission to use the platform for
              fraudulent, deceptive, or unlawful activities.
            </li>
          </ol>

          <h3 className="mt-7 text-base font-bold text-[#18302b]">
            4. Enforcement and Accountability
          </h3>
          <p className="mt-2">We reserve the right, subject to applicable law, to:</p>
          <ul className="mt-3 list-disc space-y-2 pl-5">
            <li>Restrict, suspend, or terminate accounts involved in prohibited activities.</li>
            <li>Investigate suspected violations of this policy.</li>
            <li>Restrict access to features where misuse is identified.</li>
            <li>Preserve relevant records for security, compliance, and lawful investigations.</li>
            <li>
              Cooperate with law enforcement and relevant regulatory authorities where legally
              required.
            </li>
          </ul>
          <p className="mt-4">
            We do not accept responsibility for unlawful activities independently carried out by
            users through misuse of our services. Nothing in these terms excludes any responsibility
            that cannot legally be excluded.
          </p>

          <h3 className="mt-7 text-base font-bold text-[#18302b]">5. Acceptance of Terms</h3>
          <p className="mt-2">
            By accessing, registering for, or using our platform, you acknowledge that you have
            read, understood, and agreed to these Terms of Use and Acceptable Use Policy.
          </p>
          <p className="mt-3">
            If you do not agree with these terms, you must discontinue using our services.
          </p>
          <p className="mt-3">
            We reserve the right to update these terms when necessary. Continued use of the platform
            following the publication of updated terms constitutes acceptance of the revised terms,
            to the extent permitted by applicable law.
          </p>
          <p className="mt-6 border-t border-[#18302b]/10 pt-4 text-center text-xs font-bold uppercase tracking-[0.12em] text-[#18302b]/50">
            Responsible AI Usage | Legal Compliance | User Accountability
          </p>
        </article>

        <footer className="border-t border-[#18302b]/10 bg-white px-5 py-4 sm:px-7">
          <button
            className="w-full rounded-2xl bg-[#18302b] px-5 py-3 font-bold text-white transition hover:bg-[#284a42]"
            onClick={closeWithZoom}
            type="button"
          >
            Close terms
          </button>
        </footer>
      </section>
    </div>
  );
}

export default TermsOfUse;
