import { t } from "@/i18n";
import { formatList, formatPlain } from "@/lib/format";
import type { AppError } from "./types";

/** "a\nb" from Rust → “a” e “b”; copies with the same name are listed once. */
function partNames(detail: string): string {
  return quoted([...new Set(detail.split("\n"))]);
}

const quoted = (names: string[]) => formatList(names.map((n) => `“${n}”`));

/** Turns an error from Rust into a sentence for the user. */
export function errorMessage(error: AppError): string {
  const e = t.errors;
  const plugin = Object.hasOwn(t.plugins.errors, error.code) ? t.plugins.errors[error.code as keyof typeof t.plugins.errors] : undefined;
  if (plugin) return typeof plugin === "function" ? plugin(error.detail) : plugin;
  const erp = Object.hasOwn(t.erp.errors, error.code) ? t.erp.errors[error.code as keyof typeof t.erp.errors] : undefined;
  if (erp) return typeof erp === "function" ? erp(formatList(error.detail.split("\n"))) : erp;
  switch (error.code) {
    case "unsupportedFormat":
      return e.unsupportedFormat;
    case "emptyModel":
      return e.emptyModel;
    case "sourceMissing":
      return e.sourceMissing(error.detail);
    case "linkFailed":
      return e.linkFailed;
    case "linkTooBig":
      return e.linkTooBig;
    case "linkNotModel":
      return e.linkNotModel;
    case "readFailed":
      return e.readFailed;
    case "invalidModel":
      return e.invalidModel;
    case "outsideBed":
      return e.outsideBed(error.detail);
    case "tooTall":
      return e.tooTall(error.detail);
    case "slicerNotFound":
      return e.slicerNotFound;
    case "sliceFailed":
      return e.sliceFailed;
    case "nothingPrinted":
      return e.nothingPrinted(partNames(error.detail));
    case "nozzleReach":
      return e.nozzleReach(partNames(error.detail));
    case "nozzleHeight":
      return e.nozzleHeight(partNames(error.detail));
    case "nozzleRefuses":
      return e.nozzleRefuses(error.detail.split("\n").join(", "));
    case "tooCloseInTurns":
      return e.tooCloseInTurns(quoted(error.detail.split("\n")));
    case "tooTallInTurns":
      return e.tooTallInTurns(partNames(error.detail));
    case "emptyPlate":
      return e.emptyPlate;
    case "layerTooThick":
      return e.layerTooThick(formatPlain(Number(error.detail)));
    case "invalidSetting":
      return e.invalidSetting;
    case "saveFailed":
      return e.writeFailed;
    case "bambuConnectMissing":
      return e.bambuConnectMissing;
    case "notBambu":
      return e.notBambu;
    case "noFilament":
      return e.noFilament;
    case "profileName":
      return e.profileName;
    case "profileNameTaken":
      return e.profileNameTaken;
    case "profileImport":
      return e.profileImport(error.detail);
    case "profileSave":
      return e.profileSave;
    case "profileDelete":
      return e.profileDelete;
    case "profile":
      return e.profile;
    case "thingiverseNoToken":
      return e.thingiverseNoToken;
    case "thingiverseAuth":
      return e.thingiverseAuth;
    case "thingiverseRateLimit":
      return e.thingiverseRateLimit;
    case "thingiverseOffline":
      return e.thingiverseOffline;
    case "downloadCancelled":
      return e.downloadCancelled;
    case "catalogFailed":
      return e.catalogFailed;
    case "booleanNotClosed":
      return e.booleanNotClosed;
    case "booleanEmpty":
      return e.booleanEmpty;
    case "booleanFailed":
      return e.booleanFailed;
    case "connectorsDontFit":
      return e.connectorsDontFit;
    case "grooveDoesntFit":
      return e.grooveDoesntFit;
    case "cutMissed":
      return e.cutMissed;
    case "makeFailed":
      return e.makeFailed;
    case "copyFailed":
      return e.copyFailed;
    case "textFailed":
      return e.textFailed;
    case "postProcessFailed":
      return e.postProcessFailed(error.detail);
    case "calibrationFailed":
      return e.calibrationFailed;
    case "accountNotConfigured":
      return e.accountNotConfigured;
    case "accountSignedOut":
      return e.accountSignedOut;
    case "accountLoginCancelled":
      return e.accountLoginCancelled;
    case "accountLogin":
      return e.accountLogin;
    case "accountNetwork":
      return e.accountNetwork;
    case "accountTaken":
      return e.accountTaken;
    case "accountLimit":
      return e.accountLimit;
    case "accountInvalid":
      return e.accountInvalid;
    case "accountForbidden":
      return e.accountForbidden;
    case "accountServer":
      return e.accountServer;
    case "accountKeychain":
      return e.accountKeychain;
    case "communityUnreadable":
      return e.communityUnreadable;
    case "communityNewer":
      return e.communityNewer;
    case "communityName":
      return e.communityName;
    case "communityAuthor":
      return e.communityAuthor;
    case "communityDescription":
      return e.communityDescription;
    case "communityPrinter":
      return e.communityPrinter;
    case "communityBase":
      return e.communityBase;
    case "communityReplace":
      return e.communityReplace;
    case "communityNothing":
      return e.communityNothing;
    case "communityValue":
      return e.communityValue;
    case "writeFailed":
      return e.writeFailed;
    default:
      return e.unknown;
  }
}

/** Codes whose message already says everything; the rest show the technical detail too. */
export const SELF_EXPLAINING = new Set([
  "outsideBed",
  "tooTall",
  "layerTooThick",
  "nothingPrinted",
  "nozzleReach",
  "nozzleHeight",
  "nozzleRefuses",
  "tooCloseInTurns",
  "tooTallInTurns",
  "emptyPlate",
  "noFilament",
  "unsupportedFormat",
  "profileName",
  "profileNameTaken",
  "thingiverseNoToken",
  "thingiverseAuth",
  "thingiverseRateLimit",
  "thingiverseOffline",
  "downloadCancelled",
  "booleanEmpty",
  "connectorsDontFit",
  "grooveDoesntFit",
  "cutMissed",
  "postProcessFailed",
  "accountNotConfigured",
  "accountSignedOut",
  "accountLoginCancelled",
  "accountNetwork",
  "accountTaken",
  "accountLimit",
  "accountInvalid",
  "accountForbidden",
  "communityNewer",
  "communityName",
  "communityAuthor",
  "communityDescription",
  "communityPrinter",
  "communityBase",
  "communityNothing",
  "pluginNewer",
  "pluginOff",
  "pluginTaken",
  "pluginOfficial",
  "pluginStorage",
  "pluginNotSet",
  "pluginNotFound",
  "pluginLink",
  "pluginBusy",
  "pluginStop",
  "pluginHook",
  "pluginEngine",
]);
