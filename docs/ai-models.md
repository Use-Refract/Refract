# Connect an AI

Refract works without any AI: you can write, compile, browse history and sync with git on your own. The assistant, quick actions, paper suggestions and the word-limit helper need a model. Each person connects their own in **Settings → Assistant**, and every connected model appears in the model picker under the chat, grouped by provider.

You have three options:

| Option | What you need | Who pays |
|---|---|---|
| [Your ChatGPT plan](#your-chatgpt-plan) | A paid ChatGPT plan | Your existing plan |
| [An API key](#api-keys) | An account with OpenAI, Anthropic, Google Gemini, OpenRouter, Mistral, DeepSeek, xAI or Groq | You, per use, to the provider |
| [A local model](#local-models) | Ollama, LM Studio or another server running on your machine | Nobody: it runs on your hardware |

Refract sets no spending limits: usage is between you and the provider.

## Your ChatGPT plan

Refract can use a ChatGPT subscription through **Sign in with ChatGPT**, so requests count against your plan instead of an API bill.

**On your own computer** (the Mac app, the Windows zip, `refract local`, or any Refract on `127.0.0.1`):

1. Open **Settings → Assistant**.
2. Choose **Sign in with ChatGPT** and finish in the browser that opens.

Refract waits for ChatGPT on `127.0.0.1:1455` and stores the sign-in encrypted; no file is written. The sign-in stops after 10 minutes or when you cancel it.

**On a server:** ChatGPT only accepts its sign-in from the computer you are sitting at, so you sign in on your computer and upload the result:

1. Install the `refract` command on your computer ([Install](install.md#the-refract-command)). Docker, Go, Node.js and LaTeX are not needed for this.
2. Run `refract login` and choose **Continue with ChatGPT** in the browser that opens. On a computer without a browser, `refract login --no-browser` prints the address to open.
3. In Refract, open **Settings → Assistant** and upload the credential file it wrote.

A server that listens on another address, including a container, or a loopback server reached through a reverse proxy, doesn't offer the **Sign in with ChatGPT** button: use the upload instead. To restrict a server to one ChatGPT account, its administrator sets `REFRACT_ALLOWED_SUBJECT` to the subject `refract login` prints.

## API keys

Open **Settings → Assistant → API providers**, choose a provider and paste your key. **Test** checks it by listing the provider's models.

| Provider | Reasoning levels |
|---|---|
| OpenAI | o-series, GPT-5 and codex models: low, medium, high, with reasoning summaries |
| Anthropic | Claude 3.7 and later: extended thinking off, low, medium or high |
| Google Gemini | Gemini 2.5 (low, medium, high) and Gemini 3 (low, high), with thoughts |
| OpenRouter | Models OpenRouter marks as supporting reasoning |
| Mistral, DeepSeek, xAI, Groq | The model's default |

- Keys are encrypted, belong to the person who added them, and are never sent back to the browser.
- Each chat remembers the model and reasoning level it used.
- Refract records how many tokens each model call uses (per account and model, never the text). The account menu shows this month's total, and **Settings → Assistant → Token usage** has the details. Your provider's bill is the reference.

## Local models

Run a model on your own machine with [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai), then add it in **Settings → Assistant → API providers**:

- **Ollama:** no key; the address is filled in for you (`http://localhost:11434`).
- **LM Studio, vLLM, LiteLLM and other OpenAI-compatible servers:** choose **OpenAI-compatible** and enter the server's address (and a key if it needs one).

For servers that can't list their models, type the model ids in the provider's settings.

The address must be reachable from where Refract runs. From inside Docker, a local Ollama is usually `http://host.docker.internal:11434`.

## For administrators

- `REFRACT_MODEL_AGENT` and `REFRACT_MODEL_QUICK` set default models for the assistant and for quick actions and citations, used until a person picks one.
- Provider addresses may be on private and loopback networks; link-local addresses (such as cloud metadata services) are always refused. With `REFRACT_OUTBOUND=public`, provider addresses must be public `https://` addresses, and Ollama isn't offered. See the [configuration reference](configuration.md).
- `REFRACT_OPENALEX_API_KEY` (a free [OpenAlex key](https://openalex.org/settings/api)) gives paper searches their own daily budget instead of a small shared one per IP address.
