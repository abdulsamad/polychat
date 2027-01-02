import { POLYCHAT_APP_NAME, POLYCHAT_OPERATOR } from 'utils';
import LegalPage, {
  BackupLink,
  ContactSection,
  ExternalLink,
  LegalList,
  LegalSection,
  PageLink,
} from '@/components/LegalPage';
import { features } from '@/utils/features';
import { pageMeta } from '@/utils/seo';

export const meta = () =>
  pageMeta({
    title: `Privacy | ${POLYCHAT_APP_NAME}`,
    description:
      'What PolyChat keeps in your browser, what it sends to AI providers, and how to delete it.',
    path: '/privacy',
  });

const Privacy = () => (
  <LegalPage
    title="Privacy"
    intro={
      <>
        PolyChat is run by {POLYCHAT_OPERATOR} (&quot;we&quot; on this page). Your chats are kept in
        your browser. To answer you, PolyChat sends your messages to the AI model you pick. This
        page says what goes where.
      </>
    }>
    <LegalSection title="In short">
      <LegalList>
        <li>We don&apos;t keep a copy of your chats, files or API keys.</li>
        <li>
          Free models get your messages through our server. The companies behind them may review and
          use what you send, so leave private information out.
        </li>
        <li>With your own key, messages go straight from your browser to the provider.</li>
        <li>There are no ads, and we don&apos;t sell your data.</li>
      </LegalList>
    </LegalSection>

    <LegalSection title="What stays in your browser">
      <p>
        Your chats, attached files, generated images, saved videos, assistants, memories, projects,{' '}
        {features.savedReports && ' saved reports,'} settings, Compare history and Movie Maker
        projects are stored in this browser. They don&apos;t sync to other devices. They aren&apos;t
        encrypted, so anyone who can use this browser can read them. Each chat, message and file is
        kept with the time it was made and last changed. PolyChat asks your browser not to clear
        this data when space runs low.
      </p>
      <p>
        A message you haven&apos;t sent yet, with its files, is kept in this browser too, so
        reloading the tab doesn&apos;t lose it. In an incognito chat it isn&apos;t. The prompt,
        models and names of files you last set up in Compare are kept too, until you close the tab.
      </p>
      <p>
        The browser tab shows the name of the open chat or project, so your browser&apos;s history
        has it too, and may sync it if you turned that on. An incognito chat&apos;s name is never
        shown there.
      </p>
      <p>
        Your browser also keeps PolyChat&apos;s own code, fonts and icons, so the app opens faster.
        It keeps the parts of Python that code has used too, so code starts sooner and runs without
        a connection, and the voice input you download in Settings. Nothing you write or say is in
        any of them. Your browser also remembers which account was last used here, so your chats
        open without a connection. Once you log out in PolyChat on this browser, they don&apos;t.
      </p>
      <p>
        API keys you save are encrypted and locked with your passkey or passphrase. A key you use
        without saving is gone once you close or reload the tab.
      </p>
      <p>
        A project&apos;s instructions and the text of its files go to the text model with each
        message in its chats, unless the chat uses the translator. They stay in this browser
        otherwise. Your browser reads the files itself, PDFs too. A model gets as much of their text
        as fits, and for data files it may get only the start. A model that can run Python can also
        open the files in your browser, and gets the results.
      </p>
      <p>
        Memories you add in Settings go to the text model with each message, in every chat but
        incognito and example chats, Compare and the translator. Free models, on your own OpenRouter
        key too, get them only if you turn that on, and you can turn memories off completely.
      </p>
      <p>
        Incognito chats aren&apos;t saved
        {features.savedReports && ', but a report you save from one is'}. The model&apos;s provider
        still receives what you send in them.
      </p>
    </LegalSection>

    <LegalSection title="Free models">
      <p>
        When you use a free model, your message, its files, the earlier messages the model needs,
        your assistant&apos;s and project&apos;s instructions, text from the project&apos;s files,
        today&apos;s date and, only if you turned that on, your memories pass through our server. It
        sends them on and doesn&apos;t store them. They go to one of these:
      </p>
      <LegalList>
        <li>
          Google, for Gemini models. On its free service, Google may use what you send to improve
          its products, and people may read it. See{' '}
          <ExternalLink href="https://ai.google.dev/gemini-api/terms">
            Google&apos;s Gemini API terms
          </ExternalLink>
          .
        </li>
        <li>
          OpenRouter, which passes them to the company running the model. Some of those companies
          may use them for training. See{' '}
          <ExternalLink href="https://openrouter.ai/privacy">
            OpenRouter&apos;s privacy policy
          </ExternalLink>
          .
        </li>
      </LegalList>
    </LegalSection>

    <LegalSection title="Your own keys">
      <p>
        With your own key, your browser talks to the provider directly. Your key and those messages
        never reach our server. The provider handles them under its own terms and your account
        settings. With a free Google key, Google may use what is sent, your memories included, to
        improve its products, and people may read it. OpenRouter is also told that the request came
        from PolyChat, and gets a random ID for the chat, incognito chats included, so its logs can
        group the chat&apos;s requests.
      </p>
      <p>
        With Ollama, messages go only to the server address you enter. There is one exception: in a
        project, another model on your own key can search your Ollama chats, and what it finds goes
        to its provider.
      </p>
    </LegalSection>

    <LegalSection title="Search, pictures, voice and Python">
      <LegalList>
        <li>
          Web search built into a model is run by its provider. If you add a Firecrawl key, web
          searches and the pages to read go from your browser to{' '}
          <ExternalLink href="https://www.firecrawl.dev/privacy-policy">Firecrawl</ExternalLink> in
          chats that search with it. Searches for pictures go there in any chat that can find them.
        </li>
        <li>
          Pictures found by a search load from the sites they are on. If you preview a web page a
          model wrote, it may load code and fonts from public services. Those sites see your IP
          address, as with any site you visit.
        </li>
        <li>
          PolyChat may load OpenRouter&apos;s public price list to show costs. No chat text is sent
          with that.
        </li>
        <li>
          Voice input and read aloud use your browser&apos;s own speech features. Some browsers send
          the audio or text to the company that makes them. If you download better voice input in
          Settings, speech in the languages of that download is turned into text on your device
          instead, by TinyASR, a speech model made by Telegram. The audio isn&apos;t kept or sent to
          anyone, Telegram included. That download comes from{' '}
          <ExternalLink href="https://huggingface.co/privacy">Hugging Face</ExternalLink> or{' '}
          <ExternalLink href="https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement">
            GitHub
          </ExternalLink>
          , which see your IP address. In a voice conversation, what you say is sent to the
          chat&apos;s model as soon as you pause. PolyChat itself only measures how loud you are, to
          draw the sound wave. That stays in your browser and isn&apos;t recorded.
        </li>
        <li>
          Python runs in your browser. A model that can run it gets the start of your data file and
          the results. Other models, including the free ones, may get the whole file.
        </li>
        <li>
          A model that reads PDFs gets the whole file. Others get its name, size and what Python
          reads from it.
        </li>
        <li>
          When you ask for a picture to be changed with your own key, that picture goes to an image
          model of the same provider. The chat&apos;s model gets short descriptions of the latest
          pictures in the chat: their names and what was asked for.
        </li>
        <li>
          In a project, a model on your own key can search the project&apos;s files and its other
          chats while it replies, also chats you had with another provider. The search runs in your
          browser. The parts it finds go to that model&apos;s provider. After that, the reply
          can&apos;t use the web, but later replies can, and they may quote what it found. You can
          turn this off on the project&apos;s page.
        </li>
        <li>
          Your browser reads Word and PowerPoint files, and models get their text, comments and
          tracked changes: all of it, or the start of a long file. With your own key, a model that
          reads images also gets up to 20 pictures from them, without hidden details such as where a
          photo was taken. The file itself isn&apos;t sent.
        </li>
        <li>
          With your own key, your latest document in a chat goes to the model again with each later
          message, along with other files from the same message, until you attach another document
          or leave it out. A document is a Word, PowerPoint, PDF, TXT or Markdown file.
        </li>
      </LegalList>
    </LegalSection>

    <LegalSection title="Your account">
      <p>
        You need an account only for free models.{' '}
        <ExternalLink href="https://clerk.com/legal/privacy">Clerk</ExternalLink> runs sign-in for
        us and keeps your account details, such as your name, email address and sign-in activity. We
        can see those details. We use them to run your account and to prevent abuse.
      </p>
    </LegalSection>

    <LegalSection title="What we collect">
      <LegalList>
        <li>
          Server logs for free models: your account ID, the model, language and assistant type, the
          length of the request, how long it took, how many tokens it used, and any error. We
          don&apos;t log your messages or replies, though an error message could quote part of one.
        </li>
        <li>
          Visit statistics from{' '}
          <ExternalLink href="https://www.cloudflare.com/privacypolicy/">Cloudflare</ExternalLink>,
          such as which page was opened, how fast it loaded, and your country, browser and device
          type.
        </li>
        <li>
          Cloudflare and{' '}
          <ExternalLink href="https://aws.amazon.com/privacy/">Amazon Web Services</ExternalLink>{' '}
          host PolyChat, and Clerk&apos;s sign-in code loads on every visit. All three handle your
          IP address and browser details.
        </li>
      </LegalList>
      <p>We use this to keep PolyChat working, fix problems and stop abuse.</p>
    </LegalSection>

    <LegalSection title="Cookies">
      <p>
        Clerk, which runs sign-in, sets cookies when you open PolyChat, even if you don&apos;t sign
        in. They keep you signed in and protect sign-in from abuse. PolyChat sets one of its own,
        which remembers for a week whether the sidebar was open. We set no advertising cookies.
      </p>
    </LegalSection>

    <LegalSection title="Your choices">
      <LegalList>
        <li>
          <BackupLink />. The file isn&apos;t encrypted, so keep it somewhere safe.
        </li>
        <li>
          Delete a chat from its menu, or use Delete everything in Settings to remove what this
          browser keeps for the account you are using. A picture or file stays longer after you
          delete only its message, or its chat or comparison while PolyChat is open in several tabs.
          It goes when you next open PolyChat in one tab only.
        </li>
        <li>
          Ask us to show, correct or delete your account details. Depending on where you live, the
          law may give you more rights, including to complain to your data protection authority.
        </li>
        <li>For messages a provider already received, ask that provider.</li>
      </LegalList>
    </LegalSection>

    <LegalSection title="Age">
      <p>PolyChat is for people aged 18 and over, as the free models require.</p>
    </LegalSection>

    <LegalSection title="Changes">
      <p>
        When this page changes, we update the date at the top. See also our{' '}
        <PageLink to="/terms">terms</PageLink>.
      </p>
    </LegalSection>

    <ContactSection />
  </LegalPage>
);

export default Privacy;
