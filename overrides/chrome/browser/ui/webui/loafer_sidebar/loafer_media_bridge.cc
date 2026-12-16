#include "chrome/browser/ui/webui/loafer_sidebar/loafer_media_bridge.h"

#include <algorithm>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "chrome/browser/profiles/profile.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/media_session.h"
#include "content/public/browser/media_session_service.h"
#include "content/public/browser/web_contents.h"
#include "services/media_session/public/cpp/media_session_service.h"

namespace {

using media_session::mojom::MediaSessionAction;

}  // namespace

// One media session (a tab's): its own controller, what it last said, and
// its hold through a track change (LOAF-213).
class LoaferMediaBridge::Session
    : public media_session::mojom::MediaControllerObserver {
 public:
  Session(LoaferMediaBridge* owner, const base::UnguessableToken& request_id)
      : owner_(owner), request_id_(request_id) {
    Bind();
  }
  Session(const Session&) = delete;
  Session& operator=(const Session&) = delete;
  ~Session() override = default;

  const base::UnguessableToken& request_id() const { return request_id_; }

  // A controller for its focus entry. The manager keeps one per entry, and an
  // entry goes when its session gives focus up -- a source dropped, the next
  // song loading -- taking the controller with it; the session asking again
  // gets a new entry, under the same id. So: bound again on each gain.
  void Bind() {
    controller_.reset();
    observer_.reset();
    owner_->manager_->CreateMediaControllerForSession(
        controller_.BindNewPipeAndPassReceiver(), request_id_);
    controller_->AddObserver(observer_.BindNewPipeAndPassRemote());
    // Its entry gone: nothing to show until it asks again, but the hold.
    controller_.set_disconnect_handler(
        base::BindOnce(&Session::Lost, base::Unretained(this)));
  }
  // The tab it plays in, while it has one of this profile.
  int32_t tab_id() const {
    tabs::TabInterface* tab = Tab();
    return tab ? tab->GetHandle().raw_value() : 0;
  }

  // What the stack shows for it, or null: none now, and no hold.
  //
  // A track change (LOAF-213): music sites swap the media element's source,
  // and for that moment -- as long as the next song takes to load -- the
  // session has nothing. Its last player holds while its tab is open, up to
  // kHold, and the next song takes over without the strip leaving; the
  // other sessions' strips are left alone. Its tab closed, it goes at once.
  loafer_sidebar::mojom::MediaPlayerPtr Shown() {
    loafer_sidebar::mojom::MediaPlayerPtr now = Current();
    if (!now && last_ && tabs::TabHandle(last_->tab_id).Get()) {
      if (!hold_.IsRunning()) {
        hold_.Start(FROM_HERE, kHold,
                    base::BindOnce(&Session::EndHold, base::Unretained(this)));
      }
      return last_.Clone();
    }
    hold_.Stop();
    last_ = now ? now.Clone() : nullptr;
    return now;
  }

  void Run(const std::string& action) {
    if (action == "playpause") {
      if (Playing()) {
        controller_->Suspend();
      } else {
        controller_->Resume();
      }
    } else if (action == "previous" &&
               Has(MediaSessionAction::kPreviousTrack)) {
      controller_->PreviousTrack();
    } else if (action == "next" && Has(MediaSessionAction::kNextTrack)) {
      controller_->NextTrack();
    } else if (action == "pip") {
      if (InPictureInPicture()) {
        controller_->ExitPictureInPicture();
      } else if (Has(MediaSessionAction::kEnterPictureInPicture)) {
        controller_->EnterPictureInPicture();
      }
    }
  }

  void SeekTo(double seconds) {
    if (Has(MediaSessionAction::kSeekTo)) {
      controller_->SeekTo(base::Seconds(std::max(0.0, seconds)));
    }
  }

 private:
  // How long the last player stays through a gap with no session -- a track
  // change, the next song loading -- while its tab is open (LOAF-213).
  static constexpr base::TimeDelta kHold = base::Seconds(3);

  // media_session::mojom::MediaControllerObserver:
  void MediaSessionInfoChanged(
      media_session::mojom::MediaSessionInfoPtr info) override {
    info_ = std::move(info);
    owner_->Schedule();
  }
  void MediaSessionMetadataChanged(
      const std::optional<media_session::MediaMetadata>& metadata) override {
    metadata_ = metadata;
    owner_->Schedule();
  }
  void MediaSessionActionsChanged(
      const std::vector<MediaSessionAction>& actions) override {
    actions_ = actions;
    owner_->Schedule();
  }
  void MediaSessionChanged(
      const std::optional<base::UnguessableToken>& request_id) override {
    owner_->Schedule();
  }
  void MediaSessionPositionChanged(
      const std::optional<media_session::MediaPosition>& position) override {
    position_ = position;
    owner_->Schedule();
  }

  void Lost() {
    info_ = nullptr;
    owner_->Schedule();
  }

  void EndHold() {
    last_ = nullptr;
    owner_->Schedule();
  }

  bool Has(MediaSessionAction action) const {
    return std::ranges::find(actions_, action) != actions_.end();
  }
  bool Playing() const {
    return info_ && info_->playback_state ==
                        media_session::mojom::MediaPlaybackState::kPlaying;
  }
  bool InPictureInPicture() const {
    return info_ && info_->picture_in_picture_state ==
                        media_session::mojom::MediaPictureInPictureState::
                            kInPictureInPicture;
  }

  // Its tab, if it plays in one of this profile's: a private window's sidebar
  // shows its own, and the normal windows' theirs.
  tabs::TabInterface* Tab() const {
    content::WebContents* contents =
        content::MediaSession::GetWebContentsFromRequestId(request_id_);
    if (!contents || contents->GetBrowserContext() != owner_->profile_) {
      return nullptr;
    }
    return tabs::TabInterface::MaybeGetFromContents(contents);
  }

  // The player now, or null: nothing active, or not in a tab of ours.
  loafer_sidebar::mojom::MediaPlayerPtr Current() const {
    if (!info_ ||
        info_->state ==
            media_session::mojom::MediaSessionInfo::SessionState::kInactive) {
      return nullptr;
    }
    tabs::TabInterface* tab = Tab();
    if (!tab) {
      return nullptr;
    }
    content::WebContents* contents = tab->GetContents();
    auto player = loafer_sidebar::mojom::MediaPlayer::New();
    player->tab_id = tab->GetHandle().raw_value();
    player->url = contents->GetLastCommittedURL();
    std::u16string title = metadata_ ? metadata_->title : std::u16string();
    if (title.empty()) {
      title = contents->GetTitle();
    }
    player->title = base::UTF16ToUTF8(title);
    if (metadata_) {
      player->artist = base::UTF16ToUTF8(metadata_->artist);
      player->source = base::UTF16ToUTF8(metadata_->source_title);
    }
    player->playing = Playing();
    if (position_) {
      player->position = position_->GetPosition().InSecondsF();
      const base::TimeDelta duration = position_->duration();
      // A live stream's is "max": no scrub bar for it.
      player->duration = duration.is_max() ? 0 : duration.InSecondsF();
      player->rate = player->playing ? position_->playback_rate() : 0;
    }
    player->can_play_pause =
        Has(MediaSessionAction::kPlay) || Has(MediaSessionAction::kPause);
    player->can_previous = Has(MediaSessionAction::kPreviousTrack);
    player->can_next = Has(MediaSessionAction::kNextTrack);
    player->can_seek = Has(MediaSessionAction::kSeekTo) && player->duration > 0;
    player->in_pip = InPictureInPicture();
    player->can_pip =
        player->in_pip || Has(MediaSessionAction::kEnterPictureInPicture);
    return player;
  }

  raw_ptr<LoaferMediaBridge> owner_;
  const base::UnguessableToken request_id_;
  mojo::Remote<media_session::mojom::MediaController> controller_;
  mojo::Receiver<media_session::mojom::MediaControllerObserver> observer_{
      this};
  media_session::mojom::MediaSessionInfoPtr info_;
  std::optional<media_session::MediaMetadata> metadata_;
  std::vector<MediaSessionAction> actions_;
  std::optional<media_session::MediaPosition> position_;
  // The last player shown, held through a gap.
  loafer_sidebar::mojom::MediaPlayerPtr last_;
  base::OneShotTimer hold_;
};

LoaferMediaBridge::LoaferMediaBridge(Profile* profile, Changed changed)
    : profile_(profile), changed_(std::move(changed)) {
  content::GetMediaSessionService().BindMediaControllerManager(
      manager_.BindNewPipeAndPassReceiver());
  content::GetMediaSessionService().BindAudioFocusManager(
      focus_.BindNewPipeAndPassReceiver());
  // Every session that gains focus from here on, and those holding it now.
  // A session keeps its place, playing or paused, until its tab closes or
  // navigates away (OnRequestIdReleased).
  focus_->AddObserver(focus_observer_.BindNewPipeAndPassRemote());
  focus_->GetFocusRequests(base::BindOnce(&LoaferMediaBridge::OnFocusRequests,
                                          weak_factory_.GetWeakPtr()));
}

LoaferMediaBridge::~LoaferMediaBridge() = default;

void LoaferMediaBridge::Send() {
  std::vector<loafer_sidebar::mojom::MediaPlayerPtr> players;
  for (const std::unique_ptr<Session>& session : sessions_) {
    if (loafer_sidebar::mojom::MediaPlayerPtr p = session->Shown()) {
      players.push_back(std::move(p));
    }
  }
  changed_.Run(std::move(players));
}

void LoaferMediaBridge::Run(int32_t tab_id, const std::string& action) {
  if (Session* session = ForTab(tab_id)) {
    session->Run(action);
  }
}

void LoaferMediaBridge::SeekTo(int32_t tab_id, double seconds) {
  if (Session* session = ForTab(tab_id)) {
    session->SeekTo(seconds);
  }
}

void LoaferMediaBridge::OnFocusRequests(
    std::vector<media_session::mojom::AudioFocusRequestStatePtr> requests) {
  // The manager lists its stack bottom first, the top (newest) last: the
  // order the stack keeps.
  for (const auto& request : requests) {
    if (request->request_id) {
      Track(*request->request_id);
    }
  }
}

void LoaferMediaBridge::OnFocusGained(
    media_session::mojom::AudioFocusRequestStatePtr state) {
  if (state->request_id) {
    Track(*state->request_id);
  }
}

void LoaferMediaBridge::OnFocusLost(
    media_session::mojom::AudioFocusRequestStatePtr state) {
  // Paused, or another session took the focus: it stays in the stack, in
  // its place. Its controller says what changed.
  Schedule();
}

void LoaferMediaBridge::OnRequestIdReleased(
    const base::UnguessableToken& request_id) {
  std::erase_if(sessions_, [&](const std::unique_ptr<Session>& s) {
    return s->request_id() == request_id;
  });
  Schedule();
}

void LoaferMediaBridge::Track(const base::UnguessableToken& request_id) {
  auto it = std::ranges::find_if(sessions_,
                                 [&](const std::unique_ptr<Session>& s) {
                                   return s->request_id() == request_id;
                                 });
  // One we follow keeps its place: a session asks for focus again each time
  // its tab is focused, and after every track change.
  if (it != sessions_.end()) {
    (*it)->Bind();
  } else {
    sessions_.push_back(std::make_unique<Session>(this, request_id));
  }
  Schedule();
}

LoaferMediaBridge::Session* LoaferMediaBridge::ForTab(int32_t tab_id) {
  for (const std::unique_ptr<Session>& session : sessions_) {
    if (session->tab_id() == tab_id) {
      return session.get();
    }
  }
  return nullptr;
}

void LoaferMediaBridge::Schedule() {
  if (send_pending_) {
    return;
  }
  send_pending_ = true;
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(
                     [](base::WeakPtr<LoaferMediaBridge> self) {
                       if (self) {
                         self->send_pending_ = false;
                         self->Send();
                       }
                     },
                     weak_factory_.GetWeakPtr()));
}
