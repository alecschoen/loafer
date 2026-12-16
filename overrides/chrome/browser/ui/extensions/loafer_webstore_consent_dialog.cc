#include "chrome/browser/ui/extensions/loafer_webstore_consent_dialog.h"

#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/memory/weak_ptr.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/ui/extensions/extension_dialog_utils.h"
#include "components/vector_icons/vector_icons.h"
#include "content/public/browser/web_contents.h"
#include "ui/base/models/dialog_model.h"
#include "ui/base/models/dialog_model_host.h"
#include "ui/base/models/image_model.h"
#include "ui/color/color_id.h"

namespace extensions {

namespace {

using loafer_webstore::Mode;

// Owned by the dialog model; answers |done_| exactly once.
class ConsentDelegate : public ui::DialogModelDelegate {
 public:
  explicit ConsentDelegate(base::OnceCallback<void(Mode)> done)
      : done_(std::move(done)) {}

  void Choose(Mode mode) {
    if (done_) {
      std::move(done_).Run(mode);
    }
  }

  // The extra button does not close the dialog by itself. Closing destroys
  // the dialog -- this button's own callback with it -- so it is posted.
  void ChooseOnRequest() {
    Choose(Mode::kOnRequest);
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&ConsentDelegate::Close,
                                  weak_factory_.GetWeakPtr()));
  }

 private:
  void Close() {
    if (dialog_model() && dialog_model()->host()) {
      dialog_model()->host()->Close();
    }
  }

  base::OnceCallback<void(Mode)> done_;
  base::WeakPtrFactory<ConsentDelegate> weak_factory_{this};
};

}  // namespace

void ShowLoaferWebstoreConsentDialog(
    content::WebContents* web_contents,
    base::OnceCallback<void(Mode)> done) {
  if (!web_contents) {
    std::move(done).Run(Mode::kOff);
    return;
  }
  auto delegate_unique = std::make_unique<ConsentDelegate>(std::move(done));
  ConsentDelegate* delegate = delegate_unique.get();

  // English only for now, like the rest of Loafer's own UI.
  std::unique_ptr<ui::DialogModel> dialog =
      ui::DialogModel::Builder(std::move(delegate_unique))
          .SetTitle(u"Install extensions from the Chrome Web Store?")
          .SetIcon(ui::ImageModel::FromVectorIcon(
              vector_icons::kExtensionFilledIcon, ui::kColorIcon, 20))
          .AddParagraph(ui::DialogModelLabel(
              u"Loafer doesn't contact Google for extensions until you "
              u"allow it. Installing from the store downloads the extension "
              u"from Google. Choose how its updates work:"))
          .AddParagraph(ui::DialogModelLabel(
              u"Automatic updates: Loafer checks Google for updates when it "
              u"starts and every few hours. Google sees which extensions you "
              u"have and your IP address."))
          .AddParagraph(ui::DialogModelLabel(
              u"Update when I ask: Loafer only contacts Google when you "
              u"install an extension or check for updates yourself."))
          .AddParagraph(ui::DialogModelLabel(
              u"You can change this at any time in Settings."))
          .AddOkButton(base::BindOnce(&ConsentDelegate::Choose,
                                      base::Unretained(delegate),
                                      Mode::kAutomatic),
                       ui::DialogModel::Button::Params().SetLabel(
                           u"Automatic updates"))
          .AddExtraButton(
              base::BindRepeating(
                  [](ConsentDelegate* d, const ui::Event&) {
                    d->ChooseOnRequest();
                  },
                  base::Unretained(delegate)),
              ui::DialogModel::Button::Params().SetLabel(u"Update when I ask"))
          .AddCancelButton(base::BindOnce(&ConsentDelegate::Choose,
                                          base::Unretained(delegate),
                                          Mode::kOff))
          .SetCloseActionCallback(base::BindOnce(&ConsentDelegate::Choose,
                                                 base::Unretained(delegate),
                                                 Mode::kOff))
          .SetDialogDestroyingCallback(base::BindOnce(
              &ConsentDelegate::Choose, base::Unretained(delegate), Mode::kOff))
          // Nothing is allowed by accident: Enter cancels.
          .OverrideDefaultButton(ui::mojom::DialogButton::kCancel)
          .Build();

  ShowWebModalDialog(web_contents, std::move(dialog));
}

}  // namespace extensions
