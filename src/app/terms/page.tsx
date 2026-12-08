import type { Metadata } from "next";
import Link from "next/link";

import { CONTACT_EMAIL_PLACEHOLDER, LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Terms of Use · Cultivr" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Use" updated="December 8, 2026">
      <p>
        These terms are the agreement between you and Cultivr when you use our website and
        services. By creating an account, you agree to them and to our{" "}
        <Link className="underline underline-offset-2" href="/privacy">
          Privacy Policy
        </Link>
        .
      </p>

      <h2>Who can use Cultivr</h2>
      <ul>
        <li>You must be at least 13 years old.</li>
        <li>
          If you&apos;re under 18, please use Cultivr with the knowledge and permission of a parent
          or guardian.
        </li>
        <li>You&apos;re responsible for keeping your password private and your account secure.</li>
      </ul>

      <h2>What Cultivr is, and isn&apos;t</h2>
      <p>
        Cultivr helps you organize your activities, reflect, set goals, and plan for college,
        including with an AI coach. It is guidance, not a guarantee: we can&apos;t promise
        admission to any school or program, and AI suggestions can be incomplete or wrong. Always
        check important details such as deadlines and requirements with the school or program
        directly. Cultivr is not a substitute for professional counseling, and if you&apos;re
        struggling, please reach out to a trusted adult or school counselor.
      </p>

      <h2>Your content</h2>
      <p>
        You own what you add to Cultivr. You give us permission to store and process it only as
        needed to run the service for you, as described in the Privacy Policy. You can delete it at
        any time.
      </p>

      <h2>Acceptable use</h2>
      <ul>
        <li>Be honest: don&apos;t use Cultivr to invent achievements or misrepresent yourself.</li>
        <li>Don&apos;t access other people&apos;s accounts or try to get around security or limits.</li>
        <li>Don&apos;t use automated tools to send large numbers of requests.</li>
        <li>Don&apos;t upload anything illegal, harmful, or that you don&apos;t have the right to share.</li>
      </ul>

      <h2>Ending your account</h2>
      <p>
        You can delete your account anytime in Settings. We may suspend accounts that break these
        terms or put others at risk.
      </p>

      <h2>Changes to the service and these terms</h2>
      <p>
        Cultivr is evolving, and features may change. If we make important changes to these terms,
        we&apos;ll let you know in the app before they take effect.
      </p>

      <h2>Disclaimers and liability</h2>
      <p>
        Cultivr is provided &quot;as is.&quot; To the extent allowed by law, we aren&apos;t liable
        for indirect or consequential damages arising from your use of the service, including
        admissions outcomes.
      </p>

      <h2>Contact</h2>
      <p>Questions about these terms? Email {CONTACT_EMAIL_PLACEHOLDER}.</p>
    </LegalPage>
  );
}
