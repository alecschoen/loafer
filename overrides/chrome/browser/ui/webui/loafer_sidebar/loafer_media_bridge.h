#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_MEDIA_BRIDGE_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_MEDIA_BRIDGE_H_

#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/unguessable_token.h"
#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar.mojom.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "services/media_session/public/cpp/media_metadata.h"
#include "services/media_session/public/cpp/media_position.h"
#include "services/media_session/public/mojom/audio_focus.mojom.h"
#include "services/media_session/public/mojom/media_controller.mojom.h"
#include "services/media_session/public/mojom/media_session.mojom.h"

class Profile;

// The sidebar's media players (LOAF-206, LOAF-223): every media session of
// this profile's tabs -- one per tab, playing or paused -- in the order each
// first gained audio focus, newest last, as the stack above the footer shows
// them. Followed through the audio focus manager (who holds focus) and one
// media controller per session (what it plays, and its actions).
class LoaferMediaBridge : public media_session::mojom::AudioFocusObserver {
 public:
  using Changed = base::RepeatingCallback<void(
      std::vector<loafer_sidebar::mojom::MediaPlayerPtr>)>;
  LoaferMediaBridge(Profile* profile, Changed changed);
  LoaferMediaBridge(const LoaferMediaBridge&) = delete;
  LoaferMediaBridge& operator=(const LoaferMediaBridge&) = delete;
  ~LoaferMediaBridge() override;

  // Sends the players now, newest last.
  void Send();
  // "playpause", "previous", "next", "pip", for the player of |tab_id|.
  void Run(int32_t tab_id, const std::string& action);
  void SeekTo(int32_t tab_id, double seconds);

 private:
  class Session;

  // media_session::mojom::AudioFocusObserver:
  void OnFocusGained(
      media_session::mojom::AudioFocusRequestStatePtr state) override;
  void OnFocusLost(
      media_session::mojom::AudioFocusRequestStatePtr state) override;
  void OnRequestIdReleased(const base::UnguessableToken& request_id) override;

  // The requests holding focus when we start, oldest first.
  void OnFocusRequests(
      std::vector<media_session::mojom::AudioFocusRequestStatePtr> requests);
  // A session gained focus: followed, newest, if new; bound again if not.
  void Track(const base::UnguessableToken& request_id);
  Session* ForTab(int32_t tab_id);
  // A change arrives as several calls in a row: one send after them.
  void Schedule();

  raw_ptr<Profile> profile_;
  Changed changed_;
  mojo::Remote<media_session::mojom::MediaControllerManager> manager_;
  mojo::Remote<media_session::mojom::AudioFocusManager> focus_;
  mojo::Receiver<media_session::mojom::AudioFocusObserver> focus_observer_{
      this};
  // Oldest first.
  std::vector<std::unique_ptr<Session>> sessions_;
  bool send_pending_ = false;
  base::WeakPtrFactory<LoaferMediaBridge> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SIDEBAR_LOAFER_MEDIA_BRIDGE_H_
