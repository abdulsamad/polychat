# Web search and tools

Web search works in text chats that use your own provider key. Free models answer from what
they already know.

It is on by default in new chats when the model has its own search, except in a
[project with files](#protection-from-untrusted-pages), and the model decides when a question needs
it. The provider may charge for each search. **Web search** in the message box shows whether it is
on and turns it off for that chat, also after you switch models. To turn it off for all new chats,
use **Settings > Chat defaults**. The Grammar Corrector profile starts
with it off, and chats from before this default keep the setting they had.

If a provider refuses to search, for example because the key doesn't include it, the model still
answers and the reply says it didn't search. Gemini 2 models can't run Python or make images while
search is on.

### Who searches

- **Built-in** - Models whose provider offers web search use that by default, billed by the
  provider. This covers OpenAI, Claude, Gemini, OpenRouter, and DeepSeek Pro models that support it.
- **Firecrawl** - Models without their own search can use Firecrawl if they can call tools. It
  never starts by itself: you turn it on. Once you add a Firecrawl key, chats on models with
  built-in search can switch to it with **Search with**.

PolyChat never switches from one to the other by itself, because that would change who sees
your searches and who bills you. If Firecrawl fails, runs out of credits, or has no key, the
model still answers and a notice says what was missing.

### Adding a Firecrawl key

1. Create a key in your [Firecrawl dashboard](https://www.firecrawl.dev/app/api-keys).
2. Paste it under **Settings > Providers & keys**, in the Tools card, then save it or choose **Use without saving**. Saved
   keys share the vault above, so the same passkey or passphrase unlocks them.
3. In a chat whose model has no search of its own, turn on **Web search**. In other chats, pick
   Firecrawl under **Search with** in chat settings.

Searches, image searches and page reads use your Firecrawl credits. Each reply is limited to 5
searches, of which 3 can be for images, and 3 page reads. PDFs are read up to 10 pages. With
**Detailed usage** on, you see the credits the chat and each reply used. Firecrawl receives the search text the model
writes and the addresses of the pages it opens, not the rest of your chat.

### Images from the web

With a Firecrawl key, ask to see photos of something, or to put some in the chat, and the reply
shows a grid of pictures, each with a link to its page. This works on your own key with any model
that can call tools, whoever does its web search and also with web search off. Only the picture
searches go to Firecrawl. **Find pictures** in chat settings turns it off. Select one to view it full screen, open the
original image or copy the link to its page. Explicit results are filtered out.

The pictures load from the sites they are on, so those sites can see your IP address, as when you
visit them. They aren't copied into the chat: one that its site blocks or removes is skipped, and
exported or shared chats list links to the pages instead.

Built-in search gives the model pages but no pictures, so without a Firecrawl key it's asked to
reply with links to pages likely to have them. So are Gemini 2 models while their own search is on.
In a project with files, finding pictures waits until web search is turned on.

### Protection from untrusted pages

A web page can contain text written to trick a model into leaking your chat, so:

- With Firecrawl, the model can open only pages you linked or a search found.
- In a chat whose project has files, web search starts off and links aren't opened, since text
  hidden in a file could work the same way. **Web search** in the message box says so and turns
  both on for that chat. A fork of the chat, or moving it to another project with files, starts
  with them off again. So does adding a file to the project. Once turned off, search asks again
  before it turns on.
- Perplexity's Sonar models on OpenRouter always search the web, whatever the switch says.
  With one of them in such a chat, the message box warns you.
- An image the model links to on another site loads only when you press **Load image**, which shows the
  full address first. Exported chats show a link instead. Image search results load right away,
  because their addresses come from Firecrawl and the model can't change them.
