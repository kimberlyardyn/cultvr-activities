import type { Metadata } from "next";

import { CONTACT_EMAIL_PLACEHOLDER, LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Privacy Policy · Cultivr" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="December 8, 2026">
      <p>
        Cultivr is a college-planning workspace for high school students. This policy explains what
        we collect, why, who helps us run the service, and the choices you have. We wrote it to be
        readable by students and parents.
      </p>

      <h2>The short version</h2>
      <ul>
        <li>We collect what you put into Cultivr so we can help you plan.</li>
        <li>We don&apos;t sell your information and we don&apos;t show you ads.</li>
        <li>We don&apos;t use your information to train AI models.</li>
        <li>You can download your data or delete your account at any time in Settings.</li>
        <li>Cultivr is for students 13 and older.</li>
      </ul>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account information:</strong> your name, email address, and password (stored in
          encrypted form by our sign-in provider).
        </li>
        <li>
          <strong>What you add:</strong> your profile (grade, location, focus), activities, awards,
          goals, tasks, notes, college list, guided session notes and transcripts you choose to
          save, and anything you upload.
        </li>
        <li>
          <strong>Conversations with the AI coach:</strong> the messages you type or say. When you
          use voice, your speech is converted to text to answer you; we don&apos;t keep the audio
          recordings.
        </li>
        <li>
          <strong>Basic technical information:</strong> sign-in cookies that keep you logged in,
          and limited usage records (for example, counts used for daily limits and security).
        </li>
        <li>
          <strong>Website analytics:</strong> on our public pages only (not inside your
          workspace), we use Google Analytics with advertising features turned off to understand
          visits.
        </li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To provide Cultivr: show your workspace, power the AI coach, and save your work.</li>
        <li>To keep the service secure, prevent abuse, and fix problems.</li>
        <li>To improve Cultivr for students, using information in aggregate.</li>
      </ul>
      <p>
        We don&apos;t use your information for targeted advertising, we don&apos;t sell or rent it,
        and we don&apos;t build profiles of you for any purpose other than supporting your
        education and college planning.
      </p>

      <h2>AI features</h2>
      <p>
        The AI coach is powered by OpenAI. To answer you, the relevant parts of your workspace and
        conversation are sent to OpenAI&apos;s API. Under OpenAI&apos;s API policies, this data is
        not used to train their models, and it may be kept for a limited time for abuse
        monitoring. When you ask the coach to look something up, it may search the web; your
        search topics are sent to the search provider, not your personal details.
      </p>
      <p>
        AI suggestions can be wrong. Nothing is saved to your workspace unless you approve it.
      </p>

      <h2>Who helps us run Cultivr</h2>
      <ul>
        <li>Supabase: database, file storage, and sign-in.</li>
        <li>Vercel: website hosting.</li>
        <li>OpenAI: AI coach, voice, and transcription.</li>
        <li>Google Analytics: visit statistics on public pages.</li>
      </ul>
      <p>
        These providers process information only to provide their services to us. We may also
        share information if required by law or to protect the safety of students and others.
      </p>

      <h2>Schools</h2>
      <p>
        If a school or district gives you access to Cultivr, we handle student information on the
        school&apos;s behalf and under its direction, use it only to provide the service to the
        school, and delete it when the school asks.
      </p>

      <h2>Students under 13</h2>
      <p>
        Cultivr is not intended for children under 13, and everyone confirms they are 13 or older
        when creating an account. If we learn that a child under 13 has an account, we will delete
        it. Parents can contact us at {CONTACT_EMAIL_PLACEHOLDER}.
      </p>

      <h2>How long we keep information</h2>
      <p>
        We keep your information while your account is open. When you delete your account, your
        workspace, uploads, and account are deleted right away; copies in backups are removed as
        those backups expire.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>
          <strong>Download your data:</strong> Settings, then Your data, then Download my data.
        </li>
        <li>
          <strong>Delete your account:</strong> Settings, then Your data, then Delete next to My
          account.
        </li>
        <li>You can edit or delete individual activities, notes, goals, and sessions anytime.</li>
        <li>
          Parents and guardians can contact us about their student&apos;s information at{" "}
          {CONTACT_EMAIL_PLACEHOLDER}.
        </li>
      </ul>

      <h2>Security</h2>
      <p>
        We use encrypted connections, access controls so each student can only reach their own
        data, and limits that help prevent misuse. No system is perfect, and we&apos;ll notify
        affected users as required by law if a breach occurs.
      </p>

      <h2>Changes</h2>
      <p>
        If we make important changes to this policy, we&apos;ll update this page and let you know
        in the app before they take effect.
      </p>

      <h2>Contact</h2>
      <p>Questions? Email {CONTACT_EMAIL_PLACEHOLDER}.</p>
    </LegalPage>
  );
}
