import { POLYCHAT_APP_NAME, POLYCHAT_OPERATOR } from 'utils';
import LegalPage, {
  BackupLink,
  ContactSection,
  ExternalLink,
  LegalList,
  LegalSection,
  PageLink,
} from '@/components/LegalPage';
import { pageMeta } from '@/utils/seo';

export const meta = () =>
  pageMeta({
    title: `Terms | ${POLYCHAT_APP_NAME}`,
    description:
      'The terms for using PolyChat: who can use it, AI answers, your own keys and costs, and what is not allowed.',
    path: '/terms',
  });

const Terms = () => (
  <LegalPage
    title="Terms"
    intro={
      <>
        PolyChat is run by {POLYCHAT_OPERATOR} (&quot;we&quot; on this page). By using it, you agree
        to these terms. If you don&apos;t agree, please don&apos;t use it.
      </>
    }>
    <LegalSection title="Who can use it">
      <p>
        You must be at least 18. If you use PolyChat for a company, you confirm that you may accept
        these terms for it.
      </p>
    </LegalSection>

    <LegalSection title="AI answers can be wrong">
      <p>
        The models are made and run by other companies. Their answers can be wrong, out of date or
        offensive, so check anything that matters before you rely on it.
      </p>
      <p>
        Nothing in PolyChat is medical, legal, financial or other professional advice. That includes
        assistants such as Doctor and Legal Advisor. In an emergency, call your local emergency
        number.
      </p>
    </LegalSection>

    <LegalSection title="Your content">
      <p>
        What you write and upload stays yours. You let PolyChat send it to the services needed to
        answer you, as our <PageLink to="/privacy">privacy page</PageLink> describes. Only use
        content you have the right to use.
      </p>
      <p>
        We claim no rights to the answers, images or videos you make. The model provider&apos;s
        terms decide how you may use them.
      </p>
    </LegalSection>

    <LegalSection title="Free models">
      <p>
        Free models have limits, and we may change or stop them at any time. Their providers may
        review and use your messages, so leave private information out. You must follow their rules
        too: <ExternalLink href="https://ai.google.dev/gemini-api/terms">Gemini API</ExternalLink>{' '}
        and <ExternalLink href="https://openrouter.ai/terms">OpenRouter</ExternalLink>.
      </p>
    </LegalSection>

    <LegalSection title="Your own keys and costs">
      <p>
        When you use your own key, the provider bills you and its terms apply. Prices shown in
        PolyChat are estimates, and your provider&apos;s bill is what counts. Set a spending limit
        with your provider if you want one. You are responsible for keeping your keys and account
        safe.
      </p>
    </LegalSection>

    <LegalSection title="What isn't allowed">
      <p>Don&apos;t use PolyChat to:</p>
      <LegalList>
        <li>break the law, or harm, harass or deceive people</li>
        <li>make sexual content involving minors, or intimate images of people without consent</li>
        <li>create malware, or attack or break into systems</li>
        <li>get around limits, resell the free models or use them through automated tools</li>
        <li>break the rules of the model provider you are using</li>
      </LegalList>
      <p>We may block accounts that do.</p>
    </LegalSection>

    <LegalSection title="Your chats are in your browser">
      <p>
        We have no copy of your chats. If you clear your browser&apos;s data or lose your device, we
        can&apos;t bring them back. <BackupLink /> to keep a copy.
      </p>
    </LegalSection>

    <LegalSection title="No guarantees">
      <p>
        PolyChat is provided as it is. It may have faults, change or stop working, and we don&apos;t
        promise that it will always be available or suit your purpose.
      </p>
      <p>
        As far as the law allows, we aren&apos;t liable for losses from using PolyChat, including
        lost data, provider charges or acting on an AI answer. Nothing here takes away rights the
        law gives you that can&apos;t be waived.
      </p>
    </LegalSection>

    <LegalSection title="Software made by others">
      <p>
        Python in PolyChat runs on open source software that has its own licenses.{' '}
        <ExternalLink href="/python-licenses.txt">See the software and its licenses</ExternalLink>.
        Better voice input runs on TinyASR, made by Telegram.{' '}
        <ExternalLink href="/voice-licenses.txt">See its license</ExternalLink>.
      </p>
    </LegalSection>

    <LegalSection title="Stopping and changes">
      <p>
        You can stop using PolyChat at any time. When these terms change, we update the date at the
        top. If you keep using PolyChat after that, the new terms apply.
      </p>
    </LegalSection>

    <ContactSection />
  </LegalPage>
);

export default Terms;
