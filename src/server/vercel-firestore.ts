import { getVercelOidcToken } from '@vercel/oidc';
import { GoogleAuth, IdentityPoolClient } from 'google-auth-library';
import { Firestore } from 'firebase-admin/firestore';

/** Exchanges the production function's short-lived identity for Firestore access. */
export function createVercelFirestore(projectId: string, provider: string, serviceAccountEmail: string): Firestore {
  const client = new IdentityPoolClient({
    audience: `//iam.googleapis.com/${provider}`,
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    token_url: 'https://sts.googleapis.com/v1/token',
    service_account_impersonation_url:
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${serviceAccountEmail}:generateAccessToken`,
    scopes: ['https://www.googleapis.com/auth/datastore'],
    subject_token_supplier: { getSubjectToken: () => getVercelOidcToken() },
  });

  const settings = {
    projectId,
    auth: new GoogleAuth({ projectId, authClient: client }),
  };
  return new Firestore(settings);
}
