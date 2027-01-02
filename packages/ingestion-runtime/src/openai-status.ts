import { openAICredentialStatus } from './openai-interpretation.js';
process.stdout.write(
  JSON.stringify({
    credential: await openAICredentialStatus(),
    decrypted: false,
    authentication_tested: false,
    provider_calls: 0,
  }) + '\n',
);
