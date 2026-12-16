// The one pipe to the browser for what is Loafer's (loafer_settings.mojom);
// shared by the shell and the groups.
import {PageCallbackRouter, PageHandlerFactory, PageHandlerRemote} from './loafer_settings.mojom-webui.js';

export const callbackRouter = new PageCallbackRouter();
export const handler = new PageHandlerRemote();
PageHandlerFactory.getRemote().createPageHandler(
    callbackRouter.$.bindNewPipeAndPassRemote(),
    handler.$.bindNewPipeAndPassReceiver());
