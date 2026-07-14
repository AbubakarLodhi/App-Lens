interface AppleAuthResponse {
  authorization: { id_token: string; code: string };
  user?: {
    email?: string;
    name?: { firstName?: string; lastName?: string };
  };
}

interface AppleIDAuth {
  auth: {
    init: (config: {
      clientId: string;
      scope: string;
      redirectURI: string;
      usePopup: boolean;
    }) => void;
    signIn: () => Promise<AppleAuthResponse>;
  };
}

interface Window {
  AppleID?: AppleIDAuth;
}
