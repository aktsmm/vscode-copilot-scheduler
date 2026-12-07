(function () {
  var vscode = null;
  var strings = {};
  var MAX_SANITIZE_OUTPUT_CHARS = 8000;
  var MAX_SANITIZE_INPUT_CHARS = 16000;
  var REDACTED_PLACEHOLDER = "[REDACTED]";
  var formErrorHideTimer = null;
  var successToastFadeTimer = null;
  var successToastHideTimer = null;
  var invalidFieldElement = null;
  var invalidFieldOriginalDescription = null;

  // Initial data (JSON from inline script tag)
  var initialData = {};
  try {
    var initialScript = document.getElementById("initial-data");
    if (initialScript && initialScript.textContent) {
      initialData = JSON.parse(initialScript.textContent) || {};
    }
  } catch (e) {
    initialData = {};
  }

  strings = initialData.strings || {};
  if (
    typeof strings.redactedPlaceholder === "string" &&
    strings.redactedPlaceholder
  ) {
    REDACTED_PLACEHOLDER = strings.redactedPlaceholder;
  }

  function basenameAny(p) {
    if (!p) return "";
    var s = String(p);
    var i1 = s.lastIndexOf("\\");
    var i2 = s.lastIndexOf("/");
    var i = i1 > i2 ? i1 : i2;
    return i >= 0 ? s.slice(i + 1) : s;
  }

  function basenameFromPathLike(p) {
    if (!p) return "";
    var s = String(p);
    if (/^file:\/\/\/?/i.test(s)) {
      try {
        var u = new URL(s);
        if (u.protocol === "file:") {
          s = decodeURIComponent(u.pathname || "");
          s = s.replace(/^\/([A-Za-z]:[\\/])/, "$1");
        } else {
          s = s.replace(/^file:\/\/\/?/i, "");
        }
      } catch (_e) {
        s = s.replace(/^file:\/\/\/?/i, "");
      }
    }
    return basenameAny(s);
  }

  function sanitizeSensitiveDetails(text) {
    return String(text)
      .replace(
        /(\bAuthorization\s*:\s*(?:Bearer|Basic|Token)\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
        function (_m, prefix) {
          return String(prefix) + REDACTED_PLACEHOLDER;
        },
      )
      .replace(
        /([?&](?:access[_-]?token|refresh[_-]?token|id[_-]?token|token|api[_-]?key|apikey|password|passwd)=)[^&\s]+/gi,
        function (_m, prefix) {
          return String(prefix) + REDACTED_PLACEHOLDER;
        },
      )
      .replace(
        /(\b(?:access[_-]?token|refresh[_-]?token|id[_-]?token|token|api[_-]?key|apikey|password|passwd)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
        function (_m, prefix) {
          return String(prefix) + REDACTED_PLACEHOLDER;
        },
      );
  }

  function sanitizeAbsolutePaths(text) {
    if (!text) return "";
    var input = String(text);
    if (input.length > MAX_SANITIZE_INPUT_CHARS) {
      input = input.slice(0, MAX_SANITIZE_INPUT_CHARS);
    }
    var maskedInput = sanitizeSensitiveDetails(input);
    var sanitized = maskedInput
      // Quoted file URIs (may include spaces)
      .replace(/'(file:\/\/[^']+)'/gi, function (_m, p1) {
        return "'" + basenameFromPathLike(p1) + "'";
      })
      .replace(/"(file:\/\/[^"]+)"/gi, function (_m, p1) {
        return '"' + basenameFromPathLike(p1) + '"';
      })
      // Unquoted file URIs (no spaces)
      .replace(/file:\/\/[^\s"'`]+/gi, function (m) {
        return basenameFromPathLike(m);
      })
      // Quoted Windows absolute paths / UNC (may include spaces)
      .replace(/'((?:[A-Za-z]:(?:\\|\/)|\\\\)[^']+)'/g, function (_m, p1) {
        return "'" + basenameFromPathLike(p1) + "'";
      })
      .replace(/"((?:[A-Za-z]:(?:\\|\/)|\\\\)[^"]+)"/g, function (_m, p1) {
        return '"' + basenameFromPathLike(p1) + '"';
      })
      .replace(
        /(^|[^A-Za-z0-9_])((?:[A-Za-z]:(?:\\|\/)|\\\\)(?:[^\\\/:"'`\r\n]+[\\/])+[^"'`\r\n]*\s+[^"'`\r\n]*?)(?=$|[)\],:;.!?])/g,
        function (_m, prefix, p1) {
          return String(prefix) + basenameFromPathLike(p1);
        },
      )
      .replace(
        /(^|[^A-Za-z0-9_])((?:[A-Za-z]:(?:\\|\/)|\\\\)[^"'`\r\n]*?\.[A-Za-z0-9]{1,16})(?=$|[\s)\],:;.!?])/g,
        function (_m, prefix, p1) {
          return String(prefix) + basenameFromPathLike(p1);
        },
      )
      // Unquoted Windows absolute paths / UNC (no spaces)
      .replace(
        /(^|[^A-Za-z0-9_])((?:[A-Za-z]:(?:\\|\/)|\\\\)(?:[^\s"'`\\/]+[\\/])+[^\s"'`\\/]+)/g,
        function (_m, prefix, p1) {
          return String(prefix) + basenameFromPathLike(p1);
        },
      )
      .replace(
        /(\b(?:open|stat|lstat|scandir|unlink|readFile|writeFile|rename|mkdir|rmdir|readdir|readlink|realpath|opendir|copyfile|access|chmod)\s+)((?:[A-Za-z]:(?:\\|\/))[^\s"'`\\/]+)(?=$|[\s)\],:;.!?])/gi,
        function (_m, prefix, p1) {
          return String(prefix) + basenameFromPathLike(p1);
        },
      )
      // Quoted POSIX absolute paths (may include spaces)
      .replace(/'(\/[^']+)'/g, function (_m, p1) {
        return "'" + basenameFromPathLike(p1) + "'";
      })
      .replace(/"(\/[^\"]+)"/g, function (_m, p1) {
        return '"' + basenameFromPathLike(p1) + '"';
      })
      .replace(
        /(^|[\s(])(\/(?:[^\/:"'`\r\n]+\/)+[^"'`\r\n]*\s+[^"'`\r\n]*?)(?=$|[)\],:;.!?])/g,
        function (_m, prefix, p1) {
          return String(prefix) + basenameFromPathLike(p1);
        },
      )
      .replace(
        /(^|[\s(])(\/[^"'`\r\n]*?\.[A-Za-z0-9]{1,16})(?=$|[\s)\],:;.!?])/g,
        function (_m, prefix, p1) {
          return String(prefix) + basenameFromPathLike(p1);
        },
      )
      .replace(
        /(\b(?:open|stat|lstat|scandir|unlink|readFile|writeFile|rename|mkdir|rmdir|readdir|readlink|realpath|opendir|copyfile|access|chmod)\s+)(\/[^\s"'`\/]+)(?=$|[\s)\],:;.!?])/gi,
        function (_m, prefix, p1) {
          return String(prefix) + basenameFromPathLike(p1);
        },
      )
      // Unquoted POSIX absolute paths (no spaces) — only when preceded by start/whitespace/(
      .replace(
        /(^|[\s(])(\/[^\s"'`\/]+(?:\/[^\s"'`\/]+)+)/g,
        function (_m, prefix, p1) {
          return String(prefix) + basenameFromPathLike(p1);
        },
      );
    return sanitized.length > MAX_SANITIZE_OUTPUT_CHARS
      ? sanitized.slice(0, MAX_SANITIZE_OUTPUT_CHARS)
      : sanitized;
  }

  function showFormError(text, autoHideMs) {
    var errDiv = document.getElementById("form-error");
    if (!errDiv) return;

    errDiv.textContent = String(text || "");
    errDiv.style.display = "block";

    if (formErrorHideTimer) {
      clearTimeout(formErrorHideTimer);
      formErrorHideTimer = null;
    }

    if (typeof autoHideMs === "number" && autoHideMs > 0) {
      formErrorHideTimer = setTimeout(function () {
        errDiv.style.display = "none";
        formErrorHideTimer = null;
      }, autoHideMs);
    }
  }

  function clearInvalidField() {
    if (!invalidFieldElement) return;
    invalidFieldElement.removeAttribute("aria-invalid");
    if (invalidFieldOriginalDescription === null) {
      invalidFieldElement.removeAttribute("aria-describedby");
    } else {
      invalidFieldElement.setAttribute(
        "aria-describedby",
        invalidFieldOriginalDescription,
      );
    }
    invalidFieldElement = null;
    invalidFieldOriginalDescription = null;
  }

  // Hiding a container that owns focus strands keyboard users, so move focus first.
  function rescueFocusFrom(container, fallbackElement) {
    if (!container || !container.contains) return;
    var active = document.activeElement;
    if (!active || active === container || !container.contains(active)) return;
    if (fallbackElement && typeof fallbackElement.focus === "function") {
      fallbackElement.focus();
    } else if (active.blur) {
      active.blur();
    }
  }

  function revealFieldForValidation(fieldElement) {
    if (!fieldElement || typeof fieldElement.closest !== "function") return;
    var details = fieldElement.closest("details");
    while (details) {
      details.open = true;
      details = details.parentElement
        ? details.parentElement.closest("details")
        : null;
    }
  }

  // Point the user at the field that failed instead of only showing a banner.
  function failValidation(message, fieldElement) {
    clearInvalidField();
    showFormError(message);
    if (!fieldElement) return;
    invalidFieldElement = fieldElement;
    revealFieldForValidation(fieldElement);
    invalidFieldOriginalDescription = fieldElement.getAttribute("aria-describedby");
    fieldElement.setAttribute("aria-invalid", "true");
    fieldElement.setAttribute(
      "aria-describedby",
      invalidFieldOriginalDescription
        ? invalidFieldOriginalDescription + " form-error"
        : "form-error",
    );
    if (typeof fieldElement.focus === "function") {
      fieldElement.focus();
    }
  }

  function clearPendingSubmitState() {
    pendingSubmit = false;
    if (submitBtn) submitBtn.disabled = !!templateLoadingPath;
    if (testBtn) testBtn.disabled = !!templateLoadingPath;
  }

  // textarea.value always uses LF, so CRLF file text must be normalized before comparing.
  function normalizePromptNewlines(value) {
    return String(value === undefined || value === null ? "" : value).replace(
      /\r\n?/g,
      "\n",
    );
  }

  function setTemplatePromptBaseline(value) {
    templatePromptBaseline =
      typeof value === "string" ? normalizePromptNewlines(value) : null;
    updatePromptFileNotice();
  }

  // The Local/Global radios pick where skills are listed. A task is only
  // file-backed while a prompt file is chosen; a skill is saved as an inline prompt.
  function getEffectivePromptSource() {
    var checked = document.querySelector('input[name="prompt-source"]:checked');
    var radio = checked ? String(checked.value || "inline") : "inline";
    if (radio !== "local" && radio !== "global") return "inline";
    var hasPromptFile =
      !!(templateSelect && templateSelect.value) ||
      (!!editingTaskId && !!pendingTemplatePath);
    return hasPromptFile ? radio : "inline";
  }

  function getTaskById(taskId) {
    var taskItems = Array.isArray(tasks) ? tasks : [];
    for (var i = 0; i < taskItems.length; i++) {
      if (taskItems[i] && taskItems[i].id === taskId) return taskItems[i];
    }
    return null;
  }

  function prunePromptFilePreviews() {
    Object.keys(promptFilePreviews).forEach(function (taskId) {
      var task = getTaskById(taskId);
      var preview = promptFilePreviews[taskId];
      if (
        !task ||
        !preview ||
        String(preview.promptPath || "") !==
          String(task.promptPath || "").trim()
      ) {
        delete promptFilePreviews[taskId];
      }
    });
  }

  function getPromptFilePreview(task) {
    if (!task || !task.id) return null;
    var sourceValue = task.promptSource || "inline";
    if (sourceValue !== "local" && sourceValue !== "global") return null;
    var preview = promptFilePreviews[task.id] || null;
    if (!preview) return null;
    return String(preview.promptPath || "") ===
      String(task.promptPath || "").trim()
      ? preview
      : null;
  }

  // A preview describes the task's stored prompt path, so it must be ignored
  // while the form points at a different template.
  function getActivePromptFilePreview() {
    if (!editingTaskId) return null;
    var preview = getPromptFilePreview(getTaskById(editingTaskId));
    if (!preview) return null;
    var selectedPath = templateSelect ? String(templateSelect.value || "") : "";
    if (selectedPath && selectedPath !== String(preview.promptPath || "")) {
      return null;
    }
    return preview;
  }

  function syncEditingPromptFromPreview() {
    if (!editingTaskId || !promptTextInput) return;
    var source = getEffectivePromptSource();
    if (source !== "local" && source !== "global") return;
    if (templateLoadingPath) return;

    var preview = getActivePromptFilePreview();
    if (
      !preview ||
      preview.source !== "file" ||
      typeof preview.prompt !== "string"
    ) {
      return;
    }

    if (
      promptUserEdited &&
      normalizePromptNewlines(promptTextInput.value) !==
        normalizePromptNewlines(preview.prompt)
    ) {
      return;
    }
    if (
      normalizePromptNewlines(promptTextInput.value) !==
      normalizePromptNewlines(preview.prompt)
    ) {
      promptTextInput.value = preview.prompt;
    }
    // Always re-anchor the baseline: it may have been cleared by an error toast.
    setTemplatePromptBaseline(preview.prompt);
    promptUserEdited = false;
  }

  function buildPromptFileMeta(preview) {
    if (!preview) return "";

    var parts = [];
    if (preview.promptPathDisplay) {
      parts.push(
        (strings.labelPromptFileSource || "") +
          ": " +
          basenameFromPathLike(preview.promptPathDisplay),
      );
    }
    var resolvedAtDate = preview.resolvedAt
      ? new Date(preview.resolvedAt)
      : null;
    if (resolvedAtDate && !isNaN(resolvedAtDate.getTime())) {
      parts.push(
        (strings.labelPromptFileSynced || "") +
          ": " +
          resolvedAtDate.toLocaleString(locale),
      );
    }
    if (preview.source !== "file") {
      parts.push(strings.promptFileStaleHint || "");
    } else if (preview.hasSnapshotDiff) {
      parts.push(strings.labelPromptFileDiff || "");
    }
    return parts.filter(Boolean).join(" · ");
  }

  function updatePromptFileNotice() {
    var notice = document.getElementById("prompt-file-notice");
    var messageElement = document.getElementById("prompt-file-notice-message");
    var metaElement = document.getElementById("prompt-file-notice-meta");
    var promptText = document.getElementById("prompt-text");
    var sourceInput = document.querySelector(
      'input[name="prompt-source"]:checked',
    );
    if (
      !notice ||
      !messageElement ||
      !metaElement ||
      !promptText ||
      !sourceInput
    ) {
      return;
    }

    var source = getEffectivePromptSource();
    // File-backed prompts stay read-only so the task keeps following the file.
    var isFileBackedSource = source === "local" || source === "global";
    promptText.readOnly = isFileBackedSource;
    promptText.disabled = isFileBackedSource;
    var inlineFields = document.getElementById("prompt-inline-fields");
    if (inlineFields) {
      if (isFileBackedSource) rescueFocusFrom(inlineFields, sourceInput);
      inlineFields.style.display = isFileBackedSource ? "none" : "block";
    }
    if (isFileBackedSource) {
      promptText.setAttribute("aria-readonly", "true");
    } else {
      promptText.removeAttribute("aria-readonly");
    }

    if (source === "inline") {
      messageElement.textContent = "";
      metaElement.textContent = "";
      notice.className = "prompt-file-notice";
      notice.style.display = "none";
      if (loadLatestPromptBtn) loadLatestPromptBtn.style.display = "none";
      if (openPromptFileBtn) openPromptFileBtn.style.display = "none";
      return;
    }

    var selectedPath = templateSelect ? String(templateSelect.value || "") : "";
    var loadingCurrentTemplate =
      !!templateLoadingPath && templateLoadingPath === selectedPath;
    var message = "";
    var isWarning = false;

    if (loadingCurrentTemplate) {
      message = strings.templateLoadingInProgress || "";
    } else if (templatePromptBaseline === null) {
      message = strings.promptFileNotLoadedNote || "";
      isWarning = true;
    } else {
      message = strings.promptFileExecutionNote || "";
    }

    var preview = getActivePromptFilePreview();
    var meta = buildPromptFileMeta(preview);
    var canLoadLatest =
      !!preview &&
      preview.source === "file" &&
      typeof preview.prompt === "string" &&
      normalizePromptNewlines(promptText.value) !==
        normalizePromptNewlines(preview.prompt);

    messageElement.textContent = message;
    metaElement.textContent = meta;
    metaElement.style.display = meta ? "block" : "none";
    notice.className =
      "prompt-file-notice" +
      (isWarning || (preview && preview.hasSnapshotDiff) ? " warning" : "");
    notice.style.display = message ? "block" : "none";
    if (loadLatestPromptBtn) {
      if (
        !canLoadLatest &&
        document.activeElement === loadLatestPromptBtn &&
        promptTextInput
      ) {
        promptTextInput.focus();
      }
      loadLatestPromptBtn.style.display = canLoadLatest
        ? "inline-flex"
        : "none";
    }
    if (openPromptFileBtn) {
      var canOpenPromptFile = !!(preview && preview.canOpenPromptFile);
      if (
        !canOpenPromptFile &&
        document.activeElement === openPromptFileBtn &&
        promptTextInput
      ) {
        promptTextInput.focus();
      }
      openPromptFileBtn.style.display = canOpenPromptFile
        ? "inline-flex"
        : "none";
    }
  }

  function setTemplateLoading(pathValue) {
    templateLoadingPath = pathValue ? String(pathValue) : "";
    if (submitBtn && !pendingSubmit) {
      submitBtn.disabled = !!templateLoadingPath;
    }
    if (testBtn) {
      testBtn.disabled = !!templateLoadingPath;
    }
    updatePromptFileNotice();
  }

  function clearTemplateLoading(pathValue) {
    if (
      pathValue &&
      templateLoadingPath &&
      String(pathValue) !== templateLoadingPath
    ) {
      return;
    }
    templateLoadingPath = "";
    activeTemplateRequestId = 0;
    if (submitBtn && !pendingSubmit) {
      submitBtn.disabled = false;
    }
    if (testBtn) {
      testBtn.disabled = false;
    }
    updatePromptFileNotice();
  }

  function requestTemplateLoad(selectedPath, source) {
    if (!selectedPath) {
      clearTemplateLoading();
      return;
    }
    setTemplateLoading(selectedPath);
    activeTemplateRequestId = ++templateRequestSequence;
    templatePromptEditRevision = promptEditRevision;
    vscode.postMessage({
      type: "loadPromptTemplate",
      path: selectedPath,
      source: source,
      formGeneration: taskFormGeneration,
      templateRequestId: activeTemplateRequestId,
    });
  }

  // Global error handler for debugging (kept minimal to avoid breaking the UI)
  window.onerror = function (msg, url, line, col, error) {
    var prefix = strings.webviewScriptErrorPrefix || "";
    var linePrefix = strings.webviewLinePrefix || "";
    var lineSuffix = strings.webviewLineSuffix || "";
    var rawMsg =
      msg == null ? String(strings.webviewUnknown || "") : String(msg);
    rawMsg = rawMsg.split(/\r?\n/)[0];
    var safeMsg = sanitizeAbsolutePaths(rawMsg);
    var displayMsg = safeMsg.trim()
      ? safeMsg
      : String(strings.webviewUnknown || "");
    var lineInfo =
      typeof line === "number" ? linePrefix + String(line) + lineSuffix : "";
    showFormError(prefix + displayMsg + lineInfo);
    clearTemplateLoading();
    clearPendingSubmitState();
    switchTab("create");
  };

  window.onunhandledrejection = function (ev) {
    var prefix = strings.webviewUnhandledErrorPrefix || "";
    var unknown = strings.webviewUnknown || "";
    var reason = ev && ev.reason ? ev.reason : null;
    var raw = unknown;
    if (reason) {
      if (typeof reason === "string") {
        raw = reason;
      } else if (typeof reason === "object" && reason.message) {
        raw = String(reason.message);
      } else {
        raw = String(reason);
      }
    }
    // Avoid showing multi-line stack traces in UI; keep only the first line.
    raw = String(raw).split(/\r?\n/)[0];
    var safeRaw = sanitizeAbsolutePaths(raw);
    var displayRaw = safeRaw.trim()
      ? safeRaw
      : String(strings.webviewUnknown || "");
    showFormError(prefix + displayRaw);
    clearTemplateLoading();
    clearPendingSubmitState();
    switchTab("create");
  };

  if (typeof acquireVsCodeApi === "function") {
    vscode = acquireVsCodeApi();
  } else {
    // Keep UI usable even if VS Code API is unavailable
    vscode = { postMessage: function () {} };
    showFormError(strings.webviewApiUnavailable || "");
  }

  var tasks = Array.isArray(initialData.tasks) ? initialData.tasks : [];
  var agents = Array.isArray(initialData.agents) ? initialData.agents : [];
  var chatFallbackModels = Array.isArray(initialData.chatFallbackModels)
    ? initialData.chatFallbackModels
    : [];
  var modelPickerDefault = Array.isArray(initialData.modelPickerDefault)
    ? initialData.modelPickerDefault
    : [];
  var promptTemplates = Array.isArray(initialData.promptTemplates)
    ? initialData.promptTemplates
    : [];
  var experimentalModelQualityEnabled =
    !!initialData.experimentalModelQualityEnabled;
  var experimentalModelQualityNote =
    typeof initialData.experimentalModelQualityNote === "string"
      ? initialData.experimentalModelQualityNote
      : "";
  var workspacePaths = Array.isArray(initialData.workspacePaths)
    ? initialData.workspacePaths
    : [];
  var caseInsensitivePaths = !!initialData.caseInsensitivePaths;
  var editingTaskId = null;
  var pendingAgentValue = "";
  var pendingModelValue = "";
  var pendingModelName = "";
  var pendingModelVendor = "";
  var pendingModelFamily = "";
  var pendingModelVersion = "";
  var pendingModelReasoningEffort = "";
  var agentHostModels = [];
  var agentHostModelsLoaded = false;
  var agentHostModelsLoading = false;
  var agentHostModelsError = "";
  var agentHostBindingKey = "";
  var modelConfigurationState = {};
  var modelConfigurationExecutionEnabled =
    !!initialData.modelConfigurationExecutionEnabled;
  var modelConfigurationSetupAvailable =
    !!initialData.modelConfigurationSetupAvailable;
  var modelConfigurationSetupNoteText =
    initialData.modelConfigurationSetupNote || "";
  var modelConfigurationSetup = document.getElementById(
    "model-configuration-setup",
  );
  var modelConfigurationSetupNote = document.getElementById(
    "model-configuration-setup-note",
  );
  var modelConfigurationSetupCode = document.getElementById(
    "model-configuration-setup-code",
  );
  var modelConfigurationSetupButton = document.getElementById(
    "model-configuration-setup-button",
  );
  var modelConfigurationApplyButton = document.getElementById(
    "model-configuration-apply-button",
  );
  var modelConfigurationHelpButton = document.getElementById(
    "model-configuration-help-button",
  );
  var activeConfigurationModel = null;
  var modelConfigurationReset = document.getElementById(
    "model-configuration-reset",
  );
  var pendingTemplatePath = "";
  var editingTaskEnabled = true;
  var editingTaskSnapshot = null;
  var editingTaskNormalizedSnapshot = null;
  var editingTaskCanDelete = false;
  var taskFormDirty = false;
  var taskFormRevision = 0;
  var taskFormGeneration = 0;
  var formConfirmationSequence = 0;
  var pendingFormConfirmation = null;
  var promptUserEdited = false;
  var pendingSubmit = false;
  var templateLoadingPath = "";
  var templateRequestSequence = 0;
  var activeTemplateRequestId = 0;
  var promptEditRevision = 0;
  var templatePromptEditRevision = 0;
  var templatePromptBaseline = null;
  var layoutRefreshPending = false;
  // Display-only latest prompt-file state, keyed by task id.
  var promptFilePreviews = {};

  function scheduleLayoutRefresh() {
    if (layoutRefreshPending) return;
    layoutRefreshPending = true;

    var scheduleFrame =
      typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame.bind(window)
        : function (callback) {
            return window.setTimeout(callback, 16);
          };

    scheduleFrame(function () {
      scheduleFrame(function () {
        layoutRefreshPending = false;
        if (document.body) {
          void document.body.offsetHeight;
        }
      });
    });
  }

  var defaultJitterSeconds = (function () {
    var raw = initialData.defaultJitterSeconds;
    var n = typeof raw === "number" ? raw : Number(raw);
    if (!isFinite(n)) return 600;
    var i = Math.floor(n);
    if (i < 0) return 0;
    if (i > 1800) return 1800;
    return i;
  })();
  var defaultAutoMode = !!initialData.defaultAutoMode;
  var defaultChatSession =
    initialData.defaultChatSession === "continue" ? "continue" : "new";
  var defaultChatSessionNote =
    typeof initialData.defaultChatSessionNote === "string"
      ? initialData.defaultChatSessionNote
      : "";
  var defaultScope =
    initialData.defaultScope === "global" ? "global" : "workspace";
  var showCopilotCliControls = initialData.showCopilotCliControls === true;
  var locale =
    typeof initialData.locale === "string" && initialData.locale
      ? initialData.locale
      : undefined;
  var lastRenderedTasksHtml = "";
  var taskGroupOpenState = {
    global: true,
    "other-workspaces": false,
  };
  var friendlyIntervalMinutes = Array.isArray(
    initialData.friendlyIntervalMinutes,
  )
    ? initialData.friendlyIntervalMinutes
        .map(function (value) {
          return Number(value);
        })
        .filter(function (value) {
          return Number.isFinite(value) && value > 0 && value <= 1440;
        })
    : [
        1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 16, 18, 20, 24, 30, 32, 36, 40, 45,
        48, 60, 72, 80, 90, 96, 120, 180, 240, 360, 480, 720, 1440,
      ];

  // DOM elements - with null safety
  var taskForm = document.getElementById("task-form");
  function markTaskFormDirty() {
    taskFormDirty = true;
    taskFormRevision++;
  }
  function resetTaskFormTracking() {
    taskFormDirty = false;
    promptUserEdited = false;
    taskFormRevision++;
    taskFormGeneration++;
    clearTemplateLoading();
  }
  function requestTaskFormConfirmation(kind, action) {
    var requestId = ++formConfirmationSequence;
    pendingFormConfirmation = {
      requestId: requestId,
      revision: taskFormRevision,
      action: action,
    };
    vscode.postMessage({
      type: "confirmUnsavedFormChanges",
      kind: kind,
      requestId: requestId,
    });
  }
  function finishTaskFormConfirmation(message) {
    if (
      !pendingFormConfirmation ||
      pendingFormConfirmation.requestId !== message.requestId
    ) {
      return;
    }
    var pending = pendingFormConfirmation;
    pendingFormConfirmation = null;
    if (!message.confirmed) return;
    if (pending.revision !== taskFormRevision) {
      showFormError(strings.taskFormChangedDuringConfirmation || "", 8000);
      return;
    }
    pending.action();
  }
  function openTaskFromNotification(taskId) {
    if (editingTaskId === taskId && (taskFormDirty || pendingSubmit)) {
      switchTab("create", true);
      return;
    }
    function openTask() {
      if (pendingSubmit) {
        switchTab("create", true);
        showFormError(strings.taskFormSaveInProgress || "", 8000);
        return;
      }
      window.editTask(taskId);
    }
    if (pendingSubmit || !taskFormDirty) {
      openTask();
      return;
    }
    requestTaskFormConfirmation("openTask", openTask);
  }
  if (taskForm) {
    taskForm.addEventListener("input", markTaskFormDirty, true);
    taskForm.addEventListener("change", markTaskFormDirty, true);
  }
  var taskList = document.getElementById("task-list");
  var editTaskIdInput = document.getElementById("edit-task-id");
  var submitBtn = document.getElementById("submit-btn");
  var testBtn = document.getElementById("test-btn");
  var refreshBtn = document.getElementById("refresh-btn");
  var agentRefreshBtn = document.getElementById("agent-refresh-btn");
  var cronPreset = document.getElementById("cron-preset");
  var cronExpression = document.getElementById("cron-expression");
  var runAtInput = document.getElementById("run-at");
  var afterRunSelect = document.getElementById("after-run");
  var onceFields = document.getElementById("once-fields");
  var cronFields = document.getElementById("cron-fields");
  var scheduleModes = document.querySelectorAll('input[name="schedule-mode"]');
  function isOneTimeMode() {
    var selected = document.querySelector(
      'input[name="schedule-mode"]:checked',
    );
    return !!selected && selected.value === "once";
  }
  function updateScheduleMode() {
    var once = isOneTimeMode();
    if (onceFields) onceFields.hidden = !once;
    if (cronFields) cronFields.hidden = once;
    if (runAtInput) runAtInput.required = once;
    if (cronExpression) cronExpression.required = !once;
    if (allowOverlappingRunsInput) allowOverlappingRunsInput.disabled = once;
  }
  Array.prototype.forEach.call(scheduleModes, function (radio) {
    radio.addEventListener("change", updateScheduleMode);
  });
  var agentSelect = document.getElementById("agent-select");
  var modelSelect = document.getElementById("model-select");
  var modelVariantGroup = document.getElementById("model-variant-group");
  var modelVariantSelect = document.getElementById("model-variant-select");
  var modelConfigurationGroup = document.getElementById(
    "model-configuration-group",
  );
  var modelConfigurationControls = document.getElementById(
    "model-configuration-controls",
  );
  var modelConfigurationNote = document.getElementById(
    "model-configuration-note",
  );
  var modelExperimentalNote = document.getElementById(
    "model-experimental-note",
  );
  var templateSelect = document.getElementById("template-select");
  var templateSelectGroup = document.getElementById("template-select-group");
  var templateRefreshBtn = document.getElementById("template-refresh-btn");
  var promptGroup = document.getElementById("prompt-group");
  var promptTextInput = document.getElementById("prompt-text");
  var skillSelect = document.getElementById("skill-select");
  var skillSelectGroup = document.getElementById("skill-select-group");
  var skillShowAllInput = document.getElementById("skill-show-all");
  var skillDetail = document.getElementById("skill-detail");
  var skillTemplates = Array.isArray(initialData.skills)
    ? initialData.skills
    : [];
  var skillsEnabled = initialData.skillsEnabled !== false;
  // The skill this form's prompt invokes; kept only while the prompt still starts with it.
  var selectedSkillRef = null;
  var LEADING_SLASH_COMMAND = /^\/[A-Za-z0-9][\w.:-]*(?=\s|$)/;
  var loadLatestPromptBtn = document.getElementById("load-latest-prompt-btn");
  var openPromptFileBtn = document.getElementById("open-prompt-file-btn");
  var attachmentList = document.getElementById("attachment-list");
  var attachmentEmpty = document.getElementById("attachment-empty");
  var addAttachmentBtn = document.getElementById("add-attachment-btn");
  var browseAttachmentBtn = document.getElementById("browse-attachment-btn");
  var attachmentStatus = document.getElementById("attachment-status");
  var attachmentsState = [];
  var maxAttachments =
    typeof initialData.maxAttachments === "number" &&
    initialData.maxAttachments > 0
      ? initialData.maxAttachments
      : 10;

  function announceAttachmentStatus(text) {
    if (!attachmentStatus) return;
    attachmentStatus.textContent = String(text || "");
  }

  function getCurrentScopeValue() {
    var checked = document.querySelector('input[name="scope"]:checked');
    return checked ? checked.value : "workspace";
  }

  function attachmentKey(item) {
    return item && item.source && item.path
      ? item.source + ":" + String(item.path).toLowerCase()
      : "";
  }

  function serializeAttachments(list) {
    if (!Array.isArray(list)) return "";
    return list
      .map(function (item) {
        return attachmentKey(item);
      })
      .filter(Boolean)
      .join("|");
  }

  function getAttachmentFileName(item) {
    var value = item && item.path ? String(item.path) : "";
    var parts = value.split("/");
    return parts[parts.length - 1] || value;
  }

  function renderAttachments() {
    if (!attachmentList) return;
    attachmentList.innerHTML = "";

    attachmentsState.forEach(function (item, index) {
      var name = getAttachmentFileName(item);
      var row = document.createElement("li");
      row.className = "attachment-item";

      var openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "attachment-open";
      openBtn.setAttribute(
        "aria-label",
        (strings.actionOpenAttachment || "Open attachment") + ": " + name,
      );
      var nameEl = document.createElement("span");
      nameEl.className = "attachment-name";
      nameEl.textContent = name;
      var pathEl = document.createElement("span");
      pathEl.className = "attachment-path";
      pathEl.textContent = item.path;
      openBtn.appendChild(nameEl);
      openBtn.appendChild(pathEl);
      openBtn.addEventListener("click", function () {
        vscode.postMessage({
          type: "openAttachment",
          attachment: { source: item.source, path: item.path },
          scope: getCurrentScopeValue(),
          taskId: editingTaskId || undefined,
        });
      });

      var removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "attachment-remove";
      removeBtn.textContent = "\u00d7";
      removeBtn.setAttribute(
        "aria-label",
        (strings.actionRemoveAttachment || "Remove attachment") + ": " + name,
      );
      removeBtn.addEventListener("click", function () {
        attachmentsState.splice(index, 1);
        markTaskFormDirty();
        renderAttachments();
        announceAttachmentStatus(
          (strings.attachmentRemoved || "Attachment removed") + ": " + name,
        );
        if (addAttachmentBtn) addAttachmentBtn.focus();
      });

      row.appendChild(openBtn);
      row.appendChild(removeBtn);
      attachmentList.appendChild(row);
    });

    if (attachmentEmpty) {
      attachmentEmpty.style.display =
        attachmentsState.length > 0 ? "none" : "block";
    }
  }

  function setAttachments(list) {
    var seen = {};
    attachmentsState = (Array.isArray(list) ? list : [])
      .filter(function (item) {
        var key = attachmentKey(item);
        if (!key || seen[key]) return false;
        seen[key] = true;
        return true;
      })
      .map(function (item) {
        return { source: item.source, path: String(item.path) };
      });
    renderAttachments();
  }

  function addAttachments(list) {
    var seen = {};
    attachmentsState.forEach(function (item) {
      seen[attachmentKey(item)] = true;
    });

    var added = 0;
    var rejectedForLimit = false;
    (Array.isArray(list) ? list : []).forEach(function (item) {
      var key = attachmentKey(item);
      if (!key || seen[key]) return;
      if (attachmentsState.length >= maxAttachments) {
        rejectedForLimit = true;
        return;
      }
      seen[key] = true;
      attachmentsState.push({ source: item.source, path: String(item.path) });
      added++;
    });

    if (added > 0) markTaskFormDirty();
    renderAttachments();
    if (rejectedForLimit) {
      showFormError(strings.attachmentLimitExceeded || "");
    } else if (added > 0) {
      announceAttachmentStatus(
        (strings.attachmentAdded || "Attachment added") + " (" + added + ")",
      );
    }
  }

  var autoModeInput = document.getElementById("auto-mode");
  var allowOverlappingRunsInput = document.getElementById("allow-overlapping-runs");
  var modelFallbackInput = document.getElementById("model-fallback");
  var modelFallbackStrategy = document.getElementById("model-fallback-strategy");
  var chatFallbackModelSelect = document.getElementById("chat-fallback-model");
  var hostFallbackModelSelect = document.getElementById("host-fallback-model");
  var preventAgentHostFallbackInput = document.getElementById(
    "prevent-agent-host-fallback",
  );
  var agentHostModelSelect = document.getElementById("agent-host-model");
  var agentHostModelRefresh = document.getElementById("agent-host-model-refresh");
  var agentHostModelStatus = document.getElementById("agent-host-model-status");
  var useCopilotCliInput = document.getElementById("use-copilot-cli");
  var allowSchedulerToolsInput = document.getElementById("allow-scheduler-tools");
  var taskTimeoutModeSelect = document.getElementById("task-timeout-mode");
  var taskTimeoutMinutesGroup = document.getElementById("task-timeout-minutes-group");
  var taskTimeoutMinutesInput = document.getElementById("task-timeout-minutes");
  var copilotCliControls = document.getElementById("copilot-cli-controls");
  var copilotCliConfigured = document.getElementById("copilot-cli-configured");
  var advancedSettings = document.getElementById("advanced-settings");
  var advancedSummary = document.getElementById("advanced-summary");
  var chatSessionSelect = document.getElementById("chat-session");
  var chatSessionNote = document.getElementById("chat-session-note");
  var agentHostWorkspaceModeSelect = document.getElementById(
    "agent-host-workspace-mode",
  );
  var agentHostWorkspaceModeStatus = document.getElementById(
    "agent-host-workspace-mode-status",
  );
  var savedAgentHostWorkspaceMode;
  var targetChatSelect = document.getElementById("target-chat");
  var targetChatNote = document.getElementById("target-chat-note");
  var chatRefreshBtn = document.getElementById("chat-refresh-btn");
  var jitterSecondsInput = document.getElementById("jitter-seconds");
  var maxExecutionsPerDayInput = document.getElementById(
    "max-executions-per-day",
  );
  var allowedTimeEnabledInput = document.getElementById("allowed-time-enabled");
  var allowedTimeFields = document.getElementById("allowed-time-fields");
  var allowedTimeStartInput = document.getElementById("allowed-time-start");
  var allowedTimeEndInput = document.getElementById("allowed-time-end");
  var friendlyFrequency = document.getElementById("friendly-frequency");
  var friendlyInterval = document.getElementById("friendly-interval");
  var friendlyMinute = document.getElementById("friendly-minute");
  var friendlyHour = document.getElementById("friendly-hour");
  var friendlyDow = document.getElementById("friendly-dow");
  var friendlyDom = document.getElementById("friendly-dom");
  var friendlyGenerate = document.getElementById("friendly-generate");
  var openGuruBtn = document.getElementById("open-guru-btn");
  var cronPreviewText = document.getElementById("cron-preview-text");
  var newTaskBtn = document.getElementById("new-task-btn");
  var editDeleteBtn = document.getElementById("edit-delete-btn");
  var openCreateBtn = document.getElementById("open-create-btn");
  var summaryTotal = document.getElementById("summary-total");
  var summaryEnabled = document.getElementById("summary-enabled");
  var summaryPaused = document.getElementById("summary-paused");
  var modelSelectionStatus = document.getElementById("model-selection-status");

  function getSavedTaskField(name, fallback) {
    if (editingTaskSnapshot && editingTaskSnapshot[name] !== undefined) {
      return editingTaskSnapshot[name];
    }
    return fallback;
  }

  function getUseCopilotCliForSubmit() {
    return useCopilotCliInput
      ? useCopilotCliInput.checked === true
      : getSavedTaskField("useCopilotCli", false) === true;
  }

  function updateTaskTimeoutControls() {
    if (taskTimeoutMinutesGroup && taskTimeoutModeSelect) {
      taskTimeoutMinutesGroup.hidden = taskTimeoutModeSelect.value !== "on";
    }
  }

  function setTaskTimeoutSelection(timeout) {
    var mode = timeout && timeout.mode === "off" ? "off" : timeout && timeout.mode === "on" ? "on" : "inherit";
    if (taskTimeoutModeSelect) taskTimeoutModeSelect.value = mode;
    if (taskTimeoutMinutesInput) {
      taskTimeoutMinutesInput.value =
        mode === "on" && timeout.minutes != null ? String(timeout.minutes) : "";
    }
    updateTaskTimeoutControls();
  }

  // An empty minutes field means "use the configured minutes".
  function getTimeoutForSubmit() {
    if (!taskTimeoutModeSelect) {
      return getSavedTaskField("timeout", { mode: "inherit" });
    }
    var mode = taskTimeoutModeSelect.value;
    if (mode === "off") return { mode: "off" };
    if (mode !== "on") return { mode: "inherit" };
    var raw = taskTimeoutMinutesInput ? String(taskTimeoutMinutesInput.value || "").trim() : "";
    if (!raw) return { mode: "on" };
    return { mode: "on", minutes: boundedNumber(raw, 1, 720, 180) };
  }

  if (taskTimeoutModeSelect) {
    taskTimeoutModeSelect.addEventListener("change", updateTaskTimeoutControls);
  }

  function updateCliControlVisibility() {
    var visible = !!(
      showCopilotCliControls &&
      copilotCliControls &&
      useCopilotCliInput
    );
    if (copilotCliControls) {
      if (!visible) rescueFocusFrom(copilotCliControls, advancedSummary);
      copilotCliControls.hidden = !visible;
    }
    if (copilotCliConfigured) {
      var controlIsVisible =
        visible && (!advancedSettings || advancedSettings.open);
      copilotCliConfigured.hidden =
        controlIsVisible || !getUseCopilotCliForSubmit();
    }
  }

  function collapseAdvancedSettings() {
    if (!advancedSettings) return;
    rescueFocusFrom(advancedSettings, advancedSummary);
    advancedSettings.open = false;
  }

  function getSelectedBaseModelOption() {
    if (!modelSelect || modelSelect.selectedIndex < 0) return null;
    return modelSelect.options[modelSelect.selectedIndex] || null;
  }

  function setAllowedTimeWindowEnabled(enabled, clearValues) {
    var isEnabled = !!enabled;
    if (allowedTimeEnabledInput) {
      allowedTimeEnabledInput.checked = isEnabled;
    }
    if (allowedTimeFields) {
      allowedTimeFields.classList.toggle("disabled", !isEnabled);
    }
    if (allowedTimeStartInput) {
      allowedTimeStartInput.disabled = !isEnabled;
      if (!isEnabled && clearValues) {
        allowedTimeStartInput.value = "";
      }
    }
    if (allowedTimeEndInput) {
      allowedTimeEndInput.disabled = !isEnabled;
      if (!isEnabled && clearValues) {
        allowedTimeEndInput.value = "";
      }
    }
  }

  function updateChatSessionDefaultNote() {
    updateAgentHostWorkspaceModeAvailability();
    if (!chatSessionNote) return;
    chatSessionNote.textContent = String(defaultChatSessionNote || "");
  }

  function getAgentHostWorkspaceModeForSubmit() {
    if (!agentHostWorkspaceModeSelect) {
      return getSavedTaskField("agentHostWorkspaceMode", undefined);
    }
    var value = agentHostWorkspaceModeSelect.value;
    return value === "invalid-saved"
      ? savedAgentHostWorkspaceMode
      : value === "default"
        ? undefined
        : value;
  }

  function setAgentHostWorkspaceModeSelection(value) {
    if (!agentHostWorkspaceModeSelect) return;
    var stale = Array.prototype.find.call(
      agentHostWorkspaceModeSelect.options,
      function (option) {
        return option.value === "invalid-saved";
      },
    );
    if (stale) stale.remove();
    savedAgentHostWorkspaceMode = value;
    var valid = value === undefined || value === "folder" || value === "worktree";
    if (!valid) {
      var option = document.createElement("option");
      option.value = "invalid-saved";
      option.textContent = strings.agentHostWorkspaceModeInvalid;
      agentHostWorkspaceModeSelect.appendChild(option);
    }
    agentHostWorkspaceModeSelect.value = valid
      ? value || "default"
      : "invalid-saved";
    updateAgentHostWorkspaceModeAvailability();
  }

  function updateAgentHostWorkspaceModeAvailability() {
    if (!agentHostWorkspaceModeSelect) return;
    var selection = getCurrentModelSelection();
    var cli =
      getUseCopilotCliForSubmit() &&
      !!String((selection && selection.model) || pendingModelValue || "").trim();
    var targetChatId = targetChatSelect
      ? targetChatSelect.value
      : getSavedTaskField("targetChatId", "");
    var inactive = !!(targetChatId || cli);
    agentHostWorkspaceModeSelect.disabled = inactive;
    if (agentHostWorkspaceModeStatus) {
      agentHostWorkspaceModeStatus.textContent = [
        inactive ? strings.agentHostWorkspaceModeInactive : "",
        agentHostWorkspaceModeSelect.value === "invalid-saved"
          ? strings.agentHostWorkspaceModeInvalid
          : "",
      ].filter(Boolean).join(" ");
    }
  }

  function setTargetChatSelection(bindingId, title) {
    if (!targetChatSelect) return;
    var id = String(bindingId || "");
    if (!id) {
      targetChatSelect.value = "";
      return;
    }
    var option = Array.prototype.find.call(
      targetChatSelect.options,
      function (candidate) {
        return candidate.value === id;
      },
    );
    if (!option) {
      option = document.createElement("option");
      option.value = id;
      option.textContent = String(title || id);
      targetChatSelect.appendChild(option);
    }
    targetChatSelect.value = id;
  }

  function updateTargetChatOptions(chats, error) {
    if (!targetChatSelect) return;
    var selectedId = targetChatSelect.value;
    var selectedLabel = "";
    Array.prototype.find.call(
      targetChatSelect.options,
      function (option) {
        if (option.value === selectedId) {
          selectedLabel = option.textContent || "";
          return true;
        }
        return false;
      },
    );
    while (targetChatSelect.options.length > 1) {
      targetChatSelect.remove(1);
    }
    (Array.isArray(chats) ? chats : []).forEach(function (chat) {
      if (!chat || typeof chat.bindingId !== "string") return;
      var option = document.createElement("option");
      option.value = chat.bindingId;
      var workspaces = Array.isArray(chat.workingDirectoryNames)
        ? chat.workingDirectoryNames.filter(Boolean).join(", ")
        : "";
      option.textContent =
        String(chat.title || "Untitled chat") +
        (workspaces ? " — " + workspaces : "");
      targetChatSelect.appendChild(option);
    });
    if (
      selectedId &&
      !Array.prototype.some.call(targetChatSelect.options, function (option) {
        return option.value === selectedId;
      })
    ) {
      var staleOption = document.createElement("option");
      staleOption.value = selectedId;
      staleOption.textContent = selectedLabel || selectedId;
      targetChatSelect.appendChild(staleOption);
    }
    targetChatSelect.value = selectedId;
    if (targetChatNote) {
      targetChatNote.textContent = String(
        error || strings.targetChatLoadNote || "",
      );
    }
  }

  function getAgentHostBindingSelection() {
    return getCurrentModelSelection() || {
      model: pendingModelValue,
      modelVendor: pendingModelVendor,
      modelFamily: pendingModelFamily,
      modelVersion: pendingModelVersion,
    };
  }

  function getAgentHostBindingKey(selection) {
    return JSON.stringify([
      String((selection && selection.model) || ""),
      String((selection && selection.modelVendor) || ""),
      String((selection && selection.modelFamily) || ""),
      String((selection && selection.modelVersion) || ""),
    ]);
  }

  function setAgentHostModelSelection(id, selection) {
    if (!agentHostModelSelect) return;
    var value = String(id || "");
    if (value && !selectHasOptionValue(agentHostModelSelect, value)) {
      var option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      agentHostModelSelect.appendChild(option);
    }
    agentHostModelSelect.value = value;
    agentHostBindingKey = value ? getAgentHostBindingKey(selection) : "";
  }

  function renderModelChoiceOptions(select, choices, selected, unavailableLabel) {
    if (!select) return;
    while (select.options.length > 1) select.remove(1);
    choices.forEach(function (label, value) {
      var option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.appendChild(option);
    });
    if (selected && !choices.has(selected)) {
      var saved = document.createElement("option");
      saved.value = selected;
      saved.textContent = unavailableLabel || selected;
      select.appendChild(saved);
    }
    select.value = selected;
  }

  function updateAgentHostModelOptions(fallbackId) {
    var choices = new Map();
    var duplicateIds = new Set();
    agentHostModels.forEach(function (model) {
      if (!model || typeof model.id !== "string" || !model.id.trim()) return;
      if (choices.has(model.id)) duplicateIds.add(model.id);
      choices.set(
        model.id,
        model.name ? String(model.name) + " — " + model.id : model.id,
      );
    });
    duplicateIds.forEach(function (id) {
      choices.delete(id);
    });
    var primaryId = agentHostModelSelect ? agentHostModelSelect.value : "";
    var selectedFallbackId = fallbackId;
    if (selectedFallbackId === undefined) {
      selectedFallbackId = hostFallbackModelSelect ? hostFallbackModelSelect.value : "";
    }
    renderModelChoiceOptions(agentHostModelSelect, choices, primaryId);
    renderModelChoiceOptions(hostFallbackModelSelect, choices, selectedFallbackId);
    if (!agentHostModelStatus) return;
    if (agentHostModelsLoading || agentHostModelsError) {
      agentHostModelStatus.textContent = agentHostModelsLoading
        ? strings.agentHostModelsLoading || ""
        : agentHostModelsError;
      return;
    }
    var enabledFallbackId = hostFallbackModelSelect && !hostFallbackModelSelect.disabled
      ? selectedFallbackId : "";
    var unverified = [primaryId, enabledFallbackId].some(function (id) {
      return id && !choices.has(id);
    });
    agentHostModelStatus.textContent = [
      unverified && strings.agentHostModelSavedUnverified,
      duplicateIds.size && strings.agentHostModelsDuplicate,
      agentHostModelsLoaded && !choices.size && !duplicateIds.size && strings.agentHostModelsEmpty,
    ].filter(Boolean).join(" ");
  }

  function clearChangedAgentHostBinding() {
    if (
      agentHostModelSelect &&
      agentHostModelSelect.value &&
      agentHostBindingKey &&
      agentHostBindingKey !==
        getAgentHostBindingKey(getAgentHostBindingSelection())
    ) {
      agentHostModelSelect.value = "";
      agentHostBindingKey = "";
    }
    updateAgentHostModelOptions();
  }

  function refreshAgentHostModels() {
    // The list is shared by the whole webview; only one reply can be outstanding.
    if (!agentHostModelSelect || agentHostModelsLoading) return;
    agentHostModelsLoading = true;
    if (agentHostModelStatus) {
      agentHostModelStatus.textContent = strings.agentHostModelsLoading || "";
    }
    vscode.postMessage({ type: "refreshAgentHostModels" });
  }

  function applyAgentHostModelCatalog(models, error) {
    if (!agentHostModelsLoading) return;
    agentHostModelsLoading = false;
    agentHostModelsError = error || "";
    if (!error) {
      agentHostModels = Array.isArray(models) ? models : [];
      agentHostModelsLoaded = true;
    }
    // Restore the current form selections, not the selections at request time.
    updateAgentHostModelOptions();
  }

  function normalizeModelFallbackPolicy(value) {
    var policy = value || {};
    var chat = policy.chatModel;
    return {
      strategy: policy.strategy === "similar" ? "similar" : "diverse",
      ...(chat && typeof chat.id === "string" && chat.id.trim() &&
        typeof chat.vendor === "string" && chat.vendor.trim()
        ? { chatModel: { id: chat.id, vendor: chat.vendor } }
        : {}),
      ...(typeof policy.agentHostModelId === "string" && policy.agentHostModelId.trim()
        ? { agentHostModelId: policy.agentHostModelId }
        : {}),
    };
  }

  function updateChatFallbackModelOptions(savedChoice) {
    if (!chatFallbackModelSelect) return;
    var choices = new Map();
    var duplicateKeys = new Set();
    chatFallbackModels.forEach(function (model) {
      if (!model || typeof model.id !== "string" || !model.id.trim() ||
        typeof model.vendor !== "string" || !model.vendor.trim()) return;
      var key = JSON.stringify([model.id, model.vendor]);
      if (choices.has(key)) duplicateKeys.add(key);
      choices.set(key, (model.name || model.id) + " — " + model.vendor + " / " + model.id);
    });
    duplicateKeys.forEach(function (key) { choices.delete(key); });
    var selected = savedChoice === undefined
      ? chatFallbackModelSelect.value
      : savedChoice ? JSON.stringify([savedChoice.id, savedChoice.vendor]) : "";
    var identity = selected ? JSON.parse(selected) : null;
    renderModelChoiceOptions(
      chatFallbackModelSelect,
      choices,
      selected,
      identity && identity[1] + " / " + identity[0] + " " + (strings.labelModelUnavailableSuffix || ""),
    );
  }

  function updateModelFallbackControls(fallbackId) {
    [modelFallbackStrategy, chatFallbackModelSelect, hostFallbackModelSelect].forEach(function (select) {
      if (select) select.disabled = !modelFallbackInput.checked;
    });
    updateAgentHostModelOptions(fallbackId);
  }

  function setModelFallbackSelection(task) {
    if (!modelFallbackInput) return;
    var policy = normalizeModelFallbackPolicy(task && task.modelFallbackPolicy);
    modelFallbackInput.checked = !task || task.modelFallback === true;
    if (modelFallbackStrategy) modelFallbackStrategy.value = policy.strategy;
    updateChatFallbackModelOptions(policy.chatModel || null);
    updateModelFallbackControls(policy.agentHostModelId || "");
  }

  function getModelFallbackPolicyForSubmit() {
    var chat = chatFallbackModelSelect && chatFallbackModelSelect.value
      ? JSON.parse(chatFallbackModelSelect.value) : null;
    return normalizeModelFallbackPolicy({
      strategy: modelFallbackStrategy && modelFallbackStrategy.value,
      chatModel: chat ? { id: chat[0], vendor: chat[1] } : undefined,
      agentHostModelId: hostFallbackModelSelect && hostFallbackModelSelect.value,
    });
  }

  function copyModelConfigurationForForm(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function isEditableModelConfiguration(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return false;
    var allowed = ["mode", "reasoningEffort", "speedMode", "contextSize"];
    return Object.keys(value).every(function (key) {
      var selected = value[key];
      return (
        allowed.indexOf(key) >= 0 &&
        ((typeof selected === "string" && selected.length <= 256) ||
          (typeof selected === "number" && Number.isFinite(selected)))
      );
    });
  }

  function serializeModelConfigurationForDiff(value) {
    if (value === undefined) return undefined;
    if (!value || typeof value !== "object" || Array.isArray(value))
      return JSON.stringify(value);
    return JSON.stringify(
      Object.keys(value)
        .sort()
        .map(function (key) {
          return [key, value[key]];
        }),
    );
  }

  function normalizeTaskForEditDiff(task) {
    var source = task || {};
    return {
      timeout: (function () {
        var value = source.timeout;
        if (!value || typeof value !== "object") return "inherit";
        if (value.mode === "off") return "off";
        if (value.mode === "on") {
          return "on:" + (value.minutes != null ? String(value.minutes) : "");
        }
        return "inherit";
      })(),
      name: String(source.name || ""),
      prompt: typeof source.prompt === "string" ? source.prompt : "",
      cronExpression: String(source.cronExpression || ""),
      runAt: String(source.runAt || ""),
      afterRun: source.runAt ? source.afterRun || "disable" : "",
      agent: String(source.agent || ""),
      model: String(source.model || ""),
      modelName: String(source.modelName || ""),
      modelVendor: String(source.modelVendor || ""),
      modelFamily: String(source.modelFamily || ""),
      modelVersion: String(source.modelVersion || ""),
      agentHostModelId: String(source.agentHostModelId || ""),
      modelReasoningEffort: String(source.modelReasoningEffort || ""),
      modelConfiguration: serializeModelConfigurationForDiff(
        source.modelConfiguration,
      ),
      scope: source.scope || "workspace",
      promptSource: source.promptSource || "inline",
      promptPath: String(source.promptPath || ""),
      enabled: source.enabled !== false,
      runFirstInOneMinute: !!source.runFirstInOneMinute,
      autoMode: source.autoMode === true,
      allowOverlappingRuns: source.allowOverlappingRuns !== false,
      modelFallback: source.modelFallback === true,
      modelFallbackPolicy: source.modelFallback === true
        ? JSON.stringify(normalizeModelFallbackPolicy(source.modelFallbackPolicy))
        : undefined,
      preventAgentHostFallback: source.preventAgentHostFallback === true,
      useCopilotCli: source.useCopilotCli === true,
      allowSchedulerTools: source.allowSchedulerTools === true,
      skillRef: (function () {
        var ref = normalizeSkillRefClient(source.skillRef);
        return ref ? ref.scope + "|" + ref.root + "|" + ref.name : "";
      })(),
      chatSession:
        source.chatSession === "new" || source.chatSession === "continue"
          ? source.chatSession
          : "default",
      agentHostWorkspaceMode:
        source.agentHostWorkspaceMode === undefined
          ? "default"
          : JSON.stringify(source.agentHostWorkspaceMode),
      targetChatId: String(source.targetChatId || ""),
      jitterSeconds: boundedNumber(
        source.jitterSeconds != null
          ? source.jitterSeconds
          : defaultJitterSeconds,
        0,
        1800,
        0,
      ),
      maxExecutionsPerDay: boundedNumber(
        source.maxExecutionsPerDay != null ? source.maxExecutionsPerDay : 0,
        0,
        100,
        0,
      ),
      allowedTimeStart: String(source.allowedTimeStart || "").trim(),
      allowedTimeEnd: String(source.allowedTimeEnd || "").trim(),
      attachments: serializeAttachments(source.attachments),
    };
  }

  function buildTaskUpdateData(taskData) {
    if (!editingTaskSnapshot) {
      return taskData;
    }

    var normalizedCurrent = normalizeTaskForEditDiff(taskData);
    var normalizedOriginal = editingTaskNormalizedSnapshot;
    if (!normalizedOriginal) {
      normalizedOriginal = normalizeTaskForEditDiff(editingTaskSnapshot);
    }
    var diff = {};

    Object.keys(normalizedCurrent).forEach(function (key) {
      if (key === "modelFallbackPolicy" && normalizedCurrent[key] === undefined) return;
      if (normalizedCurrent[key] !== normalizedOriginal[key]) {
        diff[key] =
          key === "agentHostWorkspaceMode" && taskData[key] === undefined
            ? "default"
            : taskData[key];
      }
    });

    return diff;
  }

  function getSelectedVariantOption() {
    if (
      !modelVariantSelect ||
      !modelVariantGroup ||
      modelVariantGroup.style.display === "none" ||
      modelVariantSelect.selectedIndex < 0
    ) {
      return null;
    }
    return modelVariantSelect.options[modelVariantSelect.selectedIndex] || null;
  }

  function getActiveModelPickerGroups() {
    return modelPickerDefault;
  }

  function clearPendingModelSelection() {
    pendingModelValue = "";
    pendingModelName = "";
    pendingModelVendor = "";
    pendingModelFamily = "";
    pendingModelVersion = "";
    pendingModelReasoningEffort = "";
  }

  function buildModelSelectionFromOption(option) {
    if (!option || !option.dataset) return null;
    return {
      model: option.dataset.modelId || option.value || "",
      modelName: option.dataset.modelName || "",
      modelVendor: option.dataset.modelVendor || "",
      modelFamily: option.dataset.modelFamily || "",
      modelVersion: option.dataset.modelVersion || "",
      modelReasoningEffort:
        modelConfigurationState !== undefined
          ? ""
          : option.dataset.modelReasoningEffort || "",
      ...(modelConfigurationState !== undefined
        ? {
            modelConfiguration: copyModelConfigurationForForm(
              modelConfigurationState,
            ),
          }
        : {}),
    };
  }

  function findModelPickerGroup(groups, key) {
    if (!Array.isArray(groups) || !key) return null;
    for (var i = 0; i < groups.length; i++) {
      var group = groups[i];
      if (group && group.key === key) {
        return group;
      }
    }
    return null;
  }

  function selectionMatchesModelSelection(
    selection,
    candidate,
    ignoreReasoningEffort,
  ) {
    if (!selection || !candidate) return false;
    var targetId = String(selection.model || "");
    var targetName = String(selection.modelName || "");
    var targetVendor = String(selection.modelVendor || "");
    var targetFamily = String(selection.modelFamily || "");
    var targetVersion = String(selection.modelVersion || "");
    var targetReasoningEffort = String(selection.modelReasoningEffort || "");

    if (targetId) {
      if (String(candidate.model || "") !== targetId) return false;
    } else if (targetName) {
      if (String(candidate.modelName || "") !== targetName) return false;
    } else {
      return false;
    }

    if (targetVendor && String(candidate.modelVendor || "") !== targetVendor) {
      return false;
    }
    if (targetFamily && String(candidate.modelFamily || "") !== targetFamily) {
      return false;
    }
    if (
      targetVersion &&
      String(candidate.modelVersion || "") !== targetVersion
    ) {
      return false;
    }
    if (
      targetReasoningEffort &&
      !ignoreReasoningEffort &&
      String(candidate.modelReasoningEffort || "") !== targetReasoningEffort
    ) {
      return false;
    }

    return true;
  }

  function findModelPickerSelection(groups, selection) {
    if (!Array.isArray(groups) || !selection) return null;
    var fallbackMatch = null;
    for (var i = 0; i < groups.length; i++) {
      var group = groups[i];
      var variants =
        group && Array.isArray(group.variants) ? group.variants : [];
      for (var j = 0; j < variants.length; j++) {
        var variant = variants[j];
        var model = variant ? variant.model || null : null;
        if (!model) continue;
        if (
          selectionMatchesModelSelection(selection, {
            model: model.id || "",
            modelName: model.name || "",
            modelVendor: model.vendor || "",
            modelFamily: model.family || "",
            modelVersion: model.version || "",
            modelReasoningEffort: variant.reasoningEffort || "",
          })
        ) {
          return {
            group: group,
            variant: variant,
          };
        }
        if (
          !fallbackMatch &&
          selectionMatchesModelSelection(
            selection,
            {
              model: model.id || "",
              modelName: model.name || "",
              modelVendor: model.vendor || "",
              modelFamily: model.family || "",
              modelVersion: model.version || "",
              modelReasoningEffort: variant.reasoningEffort || "",
            },
            true,
          )
        ) {
          fallbackMatch = {
            group: group,
            variant: variant,
          };
        }
      }
    }
    return fallbackMatch;
  }

  function clearUnavailableModelOptions(selectEl) {
    if (!selectEl || !selectEl.options) return;
    for (var i = selectEl.options.length - 1; i >= 0; i--) {
      var option = selectEl.options[i];
      if (option && option.dataset && option.dataset.unresolved === "true") {
        selectEl.remove(i);
      }
    }
  }

  function buildUnavailableModelLabel(selection) {
    var base = String(selection.modelName || selection.model || "").trim();
    var suffix = String(strings.labelModelUnavailableSuffix || "").trim();
    if (!base) {
      base = String(selection.model || "").trim();
    }
    return suffix && base ? base + " " + suffix : base;
  }

  function clearModelVariantOptions() {
    if (!modelVariantSelect) return;
    var placeholderText = strings.placeholderSelectModelVariant || "";
    modelVariantSelect.innerHTML =
      '<option value="">' + escapeHtml(placeholderText) + "</option>";
    if (modelVariantGroup) {
      rescueFocusFrom(modelVariantGroup, modelSelect);
      modelVariantGroup.style.display = "none";
    }
    scheduleLayoutRefresh();
  }

  function updateModelExperimentalNote(group) {
    if (!modelExperimentalNote) return;
    if (!group)
      group = findModelPickerGroup(
        getActiveModelPickerGroups(),
        modelSelect.value,
      );
    var hasPreviewChoices =
      group &&
      Array.isArray(group.variants) &&
      group.variants.some(function (variant) {
        return !!variant.reasoningEffort;
      });
    if (
      experimentalModelQualityEnabled &&
      experimentalModelQualityNote &&
      hasPreviewChoices &&
      modelConfigurationState === undefined
    ) {
      modelExperimentalNote.textContent = [
        strings.labelModelNote,
        experimentalModelQualityNote,
      ]
        .filter(Boolean)
        .join(" ");
      modelExperimentalNote.style.display = "block";
      return;
    }
    modelExperimentalNote.textContent = "";
    modelExperimentalNote.style.display = "none";
  }

  function updateModelVariantOptions(group, selection) {
    if (!modelVariantSelect) return;

    var variants = group && Array.isArray(group.variants) ? group.variants : [];
    var matchingConfiguration = findModelPickerSelection([group], selection);
    var selectedVariant = matchingConfiguration
      ? matchingConfiguration.variant
      : variants[0];
    if (
      modelConfigurationExecutionEnabled &&
      selection &&
      selection.modelConfiguration === undefined &&
      selectedVariant &&
      selectedVariant.legacyModelConfiguration !== undefined &&
      (!selection.modelReasoningEffort ||
        selection.modelReasoningEffort === selectedVariant.reasoningEffort)
    ) {
      selection = Object.assign({}, selection, {
        modelConfiguration: selectedVariant.legacyModelConfiguration,
        modelReasoningEffort: "",
      });
      pendingModelReasoningEffort = "";
    }
    renderModelConfigurationControls(
      matchingConfiguration
        ? matchingConfiguration.variant.model
        : variants[0] && variants[0].model,
      selection,
    );
    updateModelExperimentalNote(group);
    if (variants.length <= 1) {
      clearModelVariantOptions();
      return;
    }

    var placeholderText = strings.placeholderSelectModelVariant || "";
    modelVariantSelect.innerHTML =
      '<option value="">' +
      escapeHtml(placeholderText) +
      "</option>" +
      variants
        .map(function (variant) {
          var model = variant && variant.model ? variant.model : {};
          var label =
            variant.label || model.label || model.name || model.id || "";
          return (
            '<option value="' +
            escapeAttr(variant.key || "") +
            '" data-model-id="' +
            escapeAttr(model.id || "") +
            '" data-model-name="' +
            escapeAttr(model.name || "") +
            '" data-model-vendor="' +
            escapeAttr(model.vendor || "") +
            '" data-model-family="' +
            escapeAttr(model.family || "") +
            '" data-model-version="' +
            escapeAttr(model.version || "") +
            '" data-model-reasoning-effort="' +
            escapeAttr(variant.reasoningEffort || "") +
            '">' +
            escapeHtml(label) +
            "</option>"
          );
        })
        .join("");

    if (modelVariantGroup) {
      var hideModelVariants =
        modelConfigurationState !== undefined &&
        variants.every(function (variant) {
          return (
            variant.model.id === variants[0].model.id &&
            variant.model.version === variants[0].model.version
          );
        });
      if (hideModelVariants) rescueFocusFrom(modelVariantGroup, modelSelect);
      modelVariantGroup.style.display = hideModelVariants ? "none" : "block";
    }

    var matchedVariantKey = "";
    var matchedSelection = findModelPickerSelection([group], selection);
    if (matchedSelection && matchedSelection.variant) {
      matchedVariantKey = matchedSelection.variant.key || "";
    }

    if (
      matchedVariantKey &&
      selectHasOptionValue(modelVariantSelect, matchedVariantKey)
    ) {
      modelVariantSelect.value = matchedVariantKey;
    } else if (modelVariantSelect.options.length > 1) {
      modelVariantSelect.selectedIndex = 1;
    }

    scheduleLayoutRefresh();
  }

  function getCurrentModelSelection() {
    var selectedVariantOption = getSelectedVariantOption();
    if (selectedVariantOption && selectedVariantOption.dataset) {
      return buildModelSelectionFromOption(selectedVariantOption);
    }

    var selectedModelOption = getSelectedBaseModelOption();
    if (selectedModelOption && selectedModelOption.dataset) {
      var fromBase = buildModelSelectionFromOption(selectedModelOption);
      if (fromBase && (fromBase.model || fromBase.modelName)) {
        return fromBase;
      }
    }

    return null;
  }

  function renderModelConfigurationSetup(model) {
    if (!modelConfigurationSetup) return false;
    var visible =
      !modelConfigurationExecutionEnabled &&
      model &&
      (model.configurationStatus !== "available" ||
        (Array.isArray(model.configurationOptions) &&
          model.configurationOptions.length > 0));
    if (!visible || !modelConfigurationSetupAvailable)
      rescueFocusFrom(modelConfigurationSetup, modelSelect);
    modelConfigurationSetup.style.display = visible ? "block" : "none";
    if (modelConfigurationSetupNote)
      modelConfigurationSetupNote.textContent = visible
        ? modelConfigurationSetupNoteText
        : "";
    if (modelConfigurationSetupCode)
      modelConfigurationSetupCode.style.display =
        visible && modelConfigurationSetupAvailable ? "block" : "none";
    if (modelConfigurationSetupButton)
      modelConfigurationSetupButton.style.display =
        visible && modelConfigurationSetupAvailable ? "inline-flex" : "none";
    if (modelConfigurationApplyButton)
      modelConfigurationApplyButton.style.display =
        visible && modelConfigurationSetupAvailable ? "inline-flex" : "none";
    if (modelConfigurationHelpButton)
      modelConfigurationHelpButton.style.display =
        visible && modelConfigurationSetupAvailable ? "inline-flex" : "none";
    return !!visible;
  }

  function renderModelConfigurationControls(model, selection) {
    if (!modelConfigurationGroup || !modelConfigurationControls) return;
    activeConfigurationModel = model || null;
    var showSetup = renderModelConfigurationSetup(model);
    if (selection)
      modelConfigurationState = copyModelConfigurationForForm(
        selection.modelConfiguration,
      );
    var descriptors =
      modelConfigurationExecutionEnabled &&
      model &&
      Array.isArray(model.configurationOptions)
        ? model.configurationOptions
        : [];
    if (
      modelConfigurationState === undefined &&
      model &&
      model.configurationStatus === "available" &&
      descriptors.length &&
      !(selection && selection.modelReasoningEffort) &&
      !pendingModelReasoningEffort
    )
      modelConfigurationState = {};
    var savedKeys = modelConfigurationState
      ? Object.keys(modelConfigurationState)
      : [];
    var invalidConfiguration =
      modelConfigurationState !== undefined &&
      !isEditableModelConfiguration(modelConfigurationState);
    var showConfigurationGroup =
      showSetup ||
      (model && model.id && model.configurationStatus !== "available") ||
      (descriptors.length && modelConfigurationState !== undefined) ||
      (!modelConfigurationExecutionEnabled &&
        model &&
        Array.isArray(model.configurationOptions) &&
        model.configurationOptions.length) ||
      savedKeys.length ||
      invalidConfiguration ||
      (!modelConfigurationExecutionEnabled && pendingModelReasoningEffort);
    rescueFocusFrom(modelConfigurationControls, modelSelect);
    if (!showConfigurationGroup)
      rescueFocusFrom(modelConfigurationGroup, modelSelect);
    modelConfigurationGroup.style.display = showConfigurationGroup
      ? "block"
      : "none";
    modelConfigurationControls.innerHTML = "";
    if (modelConfigurationNote)
      modelConfigurationNote.textContent =
        model && model.configurationStatus === "available"
          ? strings.labelDynamicModelOptionsBlocked || ""
          : strings.labelModelSchemaUnavailable || "";
    var showReset =
      invalidConfiguration ||
      (!modelConfigurationExecutionEnabled &&
        (savedKeys.length || pendingModelReasoningEffort));
    if (modelConfigurationReset && !showReset)
      rescueFocusFrom(modelConfigurationReset, modelSelect);
    if (modelConfigurationReset)
      modelConfigurationReset.style.display = showReset
        ? "inline-flex"
        : "none";
    if (
      !modelConfigurationExecutionEnabled &&
      pendingModelReasoningEffort &&
      modelConfigurationNote
    )
      modelConfigurationNote.textContent +=
        " " +
        (strings.labelModelVariant || "") +
        ": " +
        pendingModelReasoningEffort;
    if (modelConfigurationState === undefined) return;
    if (invalidConfiguration) {
      if (modelConfigurationNote)
        modelConfigurationNote.textContent =
          strings.labelInvalidModelConfiguration || "";
      return;
    }
    var entries = descriptors.slice();
    savedKeys.forEach(function (key) {
      if (
        !entries.some(function (entry) {
          return entry.key === key;
        })
      )
        entries.push({ key: key, label: key, choices: [] });
    });
    entries.forEach(function (descriptor) {
      var wrapper = document.createElement("div");
      wrapper.className = "form-group col-6";
      var label = document.createElement("label");
      var select = document.createElement("select");
      select.id = "model-configuration-" + descriptor.key;
      select.disabled = !modelConfigurationExecutionEnabled;
      label.htmlFor = select.id;
      label.textContent = descriptor.label || descriptor.key;
      var inherited = document.createElement("option");
      inherited.value = "";
      inherited.textContent = strings.labelInheritModelOptions || "";
      select.appendChild(inherited);
      var choices = Array.isArray(descriptor.choices) ? descriptor.choices : [];
      var currentValue = modelConfigurationState[descriptor.key];
      var found = currentValue === undefined;
      choices.forEach(function (choice, index) {
        var option = document.createElement("option");
        option.value = String(index);
        option.textContent = choice.label;
        select.appendChild(option);
        if (choice.value === currentValue) {
          select.value = String(index);
          found = true;
        }
      });
      if (!found) {
        var unavailable = document.createElement("option");
        unavailable.value = "unavailable";
        unavailable.textContent =
          String(currentValue) +
          " " +
          (strings.labelModelUnavailableSuffix || "");
        select.appendChild(unavailable);
        select.value = "unavailable";
      }
      select.addEventListener("change", function () {
        if (select.value === "") delete modelConfigurationState[descriptor.key];
        else if (
          select.value !== "unavailable" &&
          choices[Number(select.value)]
        )
          modelConfigurationState[descriptor.key] =
            choices[Number(select.value)].value;
      });
      wrapper.appendChild(label);
      wrapper.appendChild(select);
      modelConfigurationControls.appendChild(wrapper);
    });
  }

  function updateModelSelectionStatus() {
    if (!modelSelectionStatus) return;
    var selectedModelOption =
      getSelectedVariantOption() || getSelectedBaseModelOption();
    if (
      selectedModelOption &&
      selectedModelOption.dataset &&
      selectedModelOption.dataset.unresolved === "true"
    ) {
      modelSelectionStatus.textContent = String(
        strings.labelModelUnavailableNote || "",
      );
      modelSelectionStatus.style.display = "block";
      return;
    }

    modelSelectionStatus.textContent = "";
    modelSelectionStatus.style.display = "none";
  }

  function ensureUnavailableModelOption(selectEl, selection) {
    if (!selectEl || !selection) return false;
    var modelId = String(selection.model || "").trim();
    var modelName = String(selection.modelName || "").trim();
    if (!modelId && !modelName) {
      updateModelSelectionStatus();
      return false;
    }

    clearUnavailableModelOptions(selectEl);

    var option = document.createElement("option");
    option.value = modelId;
    option.textContent = buildUnavailableModelLabel({
      model: modelId,
      modelName: modelName,
    });
    option.dataset.unresolved = "true";
    option.dataset.modelId = modelId;
    option.dataset.modelName = modelName;
    option.dataset.modelVendor = String(selection.modelVendor || "");
    option.dataset.modelFamily = String(selection.modelFamily || "");
    option.dataset.modelVersion = String(selection.modelVersion || "");
    option.dataset.modelReasoningEffort = String(
      selection.modelReasoningEffort || "",
    );
    selectEl.appendChild(option);
    selectEl.selectedIndex = selectEl.options.length - 1;
    updateModelVariantOptions(null, selection);
    updateModelSelectionStatus();
    return true;
  }

  function updateModelOptions(selection) {
    if (!modelSelect) return false;

    var groups = Array.isArray(getActiveModelPickerGroups())
      ? getActiveModelPickerGroups()
      : [];
    clearUnavailableModelOptions(modelSelect);

    if (groups.length === 0) {
      var noText = strings.placeholderNoModels || "";
      modelSelect.innerHTML =
        '<option value="">' + escapeHtml(noText) + "</option>";
      updateModelVariantOptions(null, selection);
      updateModelSelectionStatus();
      return false;
    }

    var matchedSelection = findModelPickerSelection(groups, selection);
    var previousGroupKey = modelSelect.value || "";
    var selectText = strings.placeholderSelectModel || "";
    var placeholder =
      '<option value="">' + escapeHtml(selectText) + "</option>";
    var providerGroups = new Map();
    groups.forEach(function (group) {
      var vendor = group.vendor || "";
      if (!providerGroups.has(vendor)) providerGroups.set(vendor, []);
      providerGroups.get(vendor).push(group);
    });
    modelSelect.innerHTML =
      placeholder +
      Array.from(providerGroups.entries())
        .map(function (entry) {
          var vendor = entry[0];
          var options = entry[1]
            .map(function (group) {
              var defaultVariant =
                group &&
                Array.isArray(group.variants) &&
                group.variants.length > 0
                  ? group.variants[0]
                  : null;
              var defaultModel =
                defaultVariant && defaultVariant.model
                  ? defaultVariant.model
                  : {};
              return (
                '<option value="' +
                escapeAttr(group.key || "") +
                '" data-model-id="' +
                escapeAttr(defaultModel.id || "") +
                '" data-model-name="' +
                escapeAttr(defaultModel.name || "") +
                '" data-model-vendor="' +
                escapeAttr(defaultModel.vendor || "") +
                '" data-model-family="' +
                escapeAttr(defaultModel.family || "") +
                '" data-model-version="' +
                escapeAttr(defaultModel.version || "") +
                '">' +
                escapeHtml(group.label || "") +
                "</option>"
              );
            })
            .join("");
          return vendor
            ? '<optgroup label="' +
                escapeAttr(vendor) +
                '">' +
                options +
                "</optgroup>"
            : options;
        })
        .join("");

    if (matchedSelection && matchedSelection.group) {
      modelSelect.value = matchedSelection.group.key || "";
    } else if (
      previousGroupKey &&
      selectHasOptionValue(modelSelect, previousGroupKey)
    ) {
      modelSelect.value = previousGroupKey;
    } else {
      modelSelect.value = "";
    }

    var selectedGroup = findModelPickerGroup(groups, modelSelect.value || "");
    updateModelVariantOptions(selectedGroup, selection);
    updateModelSelectionStatus();
    scheduleLayoutRefresh();
    return selection ? !!matchedSelection : !!selectedGroup;
  }

  function applyModelSelection(selection) {
    if (!selection) {
      updateModelOptions(null);
      return false;
    }

    if (updateModelOptions(selection)) {
      return true;
    }

    return ensureUnavailableModelOption(modelSelect, selection);
  }

  function normalizeWorkspacePath(p) {
    if (!p) return "";
    var s = String(p).replace(/\\/g, "/");
    if (s === "/") return "/";
    s = s.replace(/\/+$/, "");
    if (s === "") return "/";
    return caseInsensitivePaths ? s.toLowerCase() : s;
  }

  function isTaskInCurrentWorkspace(task) {
    if (!task || task.scope !== "workspace") return false;
    var wsPath = task.workspacePath || "";
    if (!wsPath) return false;
    return (workspacePaths || []).some(function (p) {
      return normalizeWorkspacePath(p) === normalizeWorkspacePath(wsPath);
    });
  }

  function getCreateTabButton() {
    return document.querySelector('.tab-button[data-tab="create"]');
  }

  function setCreateTabLabel(isEditing) {
    var btn = getCreateTabButton();
    if (!btn) return;
    var label = isEditing
      ? strings.tabEdit || strings.tabCreate
      : strings.tabCreate;
    if (label) btn.textContent = label;
  }

  function setEditingMode(taskId, options) {
    editingTaskId = taskId || null;
    editingTaskCanDelete =
      !!editingTaskId && (!options || options.canDelete !== false);
    if (editTaskIdInput) editTaskIdInput.value = editingTaskId || "";
    setCreateTabLabel(!!editingTaskId);

    if (submitBtn) {
      var label = editingTaskId ? strings.actionSave : strings.actionCreate;
      if (label) submitBtn.textContent = label;
    }
    if (newTaskBtn) {
      newTaskBtn.style.display = editingTaskId ? "inline-flex" : "none";
    }
    if (editDeleteBtn) {
      editDeleteBtn.style.display = editingTaskCanDelete
        ? "inline-flex"
        : "none";
    }
  }

  // Tab switching function
  function switchTab(tabName, formOpened) {
    if (tabName !== "create" && tabName !== "list") return;
    var targetBtn = document.querySelector(
      '.tab-button[data-tab="' + tabName + '"]',
    );
    var targetContent = document.getElementById(tabName + "-tab");
    if (!targetBtn || !targetContent) return;
    var isNewlyVisible = targetBtn.getAttribute("aria-selected") !== "true";
    var active = document.activeElement;
    var focusWasInHiddenPanel = false;
    var focusWasOnPreviousTab = false;

    document.querySelectorAll(".tab-button").forEach(function (b) {
      if (b !== targetBtn && b === active) focusWasOnPreviousTab = true;
      b.classList.remove("active");
      b.setAttribute("aria-selected", "false");
      b.setAttribute("tabindex", "-1");
    });
    document.querySelectorAll(".tab-content").forEach(function (c) {
      if (c !== targetContent && active && c.contains(active)) {
        focusWasInHiddenPanel = true;
      }
      c.classList.remove("active");
    });
    if (targetBtn) {
      targetBtn.classList.add("active");
      targetBtn.setAttribute("aria-selected", "true");
      targetBtn.setAttribute("tabindex", "0");
    }
    if (targetContent) targetContent.classList.add("active");
    // Focus must not stay inside a panel that just became display:none.
    if (focusWasInHiddenPanel || focusWasOnPreviousTab) {
      targetBtn.focus();
    }
    if (tabName === "create" && (isNewlyVisible || formOpened)) {
      refreshAgentHostModels();
    }
    scheduleLayoutRefresh();
  }

  function openCreateTaskForm() {
    clearPendingSubmitState();
    resetForm();
    switchTab("create", true);
    try {
      var taskNameEl = document.getElementById("task-name");
      if (taskNameEl && typeof taskNameEl.focus === "function") {
        taskNameEl.focus();
      }
    } catch (e) {
      // ignore
    }
  }

  // Keep pending values in sync when the user explicitly changes selection
  if (agentSelect) {
    agentSelect.addEventListener("change", function () {
      pendingAgentValue = "";
    });
  }
  // Global tasks run in any window, so workspace-relative attachments are rejected on save.
  document.addEventListener("change", function (e) {
    var target = e.target;
    if (!target || target.name !== "scope" || !target.checked) return;
    if (target.value !== "global") return;
    var hasLocal = attachmentsState.some(function (item) {
      return item && item.source === "local";
    });
    if (hasLocal) {
      showFormError(strings.attachmentLocalOnGlobalScope || "", 10000);
    }
  });
  if (modelSelect) {
    modelSelect.addEventListener("change", function () {
      clearUnavailableModelOptions(modelSelect);
      clearPendingModelSelection();
      var group = findModelPickerGroup(
        getActiveModelPickerGroups(),
        modelSelect.value,
      );
      var model = group && group.variants[0] && group.variants[0].model;
      modelConfigurationState =
        modelConfigurationExecutionEnabled &&
        model &&
        model.configurationStatus === "available" &&
        Array.isArray(model.configurationOptions) &&
        model.configurationOptions.length
          ? {}
          : undefined;
      updateModelVariantOptions(group, null);
      clearChangedAgentHostBinding();
      updateModelSelectionStatus();
      scheduleLayoutRefresh();
    });
  }
  if (modelVariantSelect) {
    modelVariantSelect.addEventListener("change", function () {
      if (!modelConfigurationExecutionEnabled && modelConfigurationState)
        return;
      clearPendingModelSelection();
      if (modelConfigurationState !== undefined) modelConfigurationState = {};
      var group = findModelPickerGroup(
        getActiveModelPickerGroups(),
        modelSelect.value,
      );
      var variant =
        group &&
        group.variants.find(function (entry) {
          return entry.key === modelVariantSelect.value;
        });
      updateModelVariantOptions(
        group,
        variant
          ? {
              model: variant.model.id,
              modelVendor: variant.model.vendor,
              modelVersion: variant.model.version,
              modelReasoningEffort: variant.reasoningEffort || "",
            }
          : null,
      );
      clearChangedAgentHostBinding();
      updateModelSelectionStatus();
      scheduleLayoutRefresh();
    });
  }
  var releaseChannelButton = document.getElementById("release-channel-button");
  if (releaseChannelButton) {
    releaseChannelButton.addEventListener("click", function () {
      vscode.postMessage({ type: "openReleaseChannel" });
    });
  }
  if (modelConfigurationSetupButton) {
    modelConfigurationSetupButton.addEventListener("click", function () {
      if (!modelConfigurationSetupAvailable) return;
      vscode.postMessage({ type: "openModelRuntimeArguments" });
    });
  }
  if (modelConfigurationApplyButton) {
    modelConfigurationApplyButton.addEventListener("click", function () {
      if (!modelConfigurationSetupAvailable) return;
      vscode.postMessage({ type: "applyModelRuntimeArguments" });
    });
  }
  if (modelConfigurationHelpButton) {
    modelConfigurationHelpButton.addEventListener("click", function () {
      if (!modelConfigurationSetupAvailable) return;
      vscode.postMessage({ type: "openAutoEnableSettings" });
    });
  }
  if (modelConfigurationReset) {
    modelConfigurationReset.addEventListener("click", function () {
      modelConfigurationState = {};
      pendingModelReasoningEffort = "";
      renderModelConfigurationControls(activeConfigurationModel, null);
      markTaskFormDirty();
    });
  }
  if (templateSelect) {
    templateSelect.addEventListener("change", function () {
      pendingTemplatePath = templateSelect ? templateSelect.value : "";
      setTemplatePromptBaseline(null);
    });
  }

  window.addEventListener("resize", function () {
    scheduleLayoutRefresh();
  });

  // Use event delegation for tab buttons (works even when clicking text/child nodes)
  function resolveTabButton(node) {
    var el = node && node.nodeType === 3 ? node.parentElement : node;
    while (el && el !== document.body) {
      if (el.classList && el.classList.contains("tab-button")) {
        return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  function handleTabKeydown(event) {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.isComposing
    )
      return;
    var button = resolveTabButton(event.target);
    if (!button) return;
    var buttons = Array.prototype.slice.call(
      document.querySelectorAll(".tab-button"),
    );
    var index = buttons.indexOf(button);
    if (index < 0) return;
    if (event.key === "ArrowRight") index = (index + 1) % buttons.length;
    else if (event.key === "ArrowLeft")
      index = (index + buttons.length - 1) % buttons.length;
    else if (event.key === "Home") index = 0;
    else if (event.key === "End") index = buttons.length - 1;
    else return;
    event.preventDefault();
    event.stopPropagation();
    switchTab(buttons[index].getAttribute("data-tab"));
    buttons[index].focus();
  }

  document.addEventListener("keydown", handleTabKeydown);

  document.addEventListener("click", function (e) {
    var button = resolveTabButton(e.target);
    if (!button) return;
    e.preventDefault();
    e.stopPropagation();
    var tabName = button.getAttribute("data-tab");
    if (tabName) {
      switchTab(tabName);
    }
  });

  document.addEventListener("click", function (e) {
    var el =
      e.target && e.target.nodeType === 3 ? e.target.parentElement : e.target;
    while (el && el !== document.body) {
      if (el.getAttribute && el.getAttribute("data-open-create") === "true") {
        e.preventDefault();
        openCreateTaskForm();
        return;
      }
      el = el.parentElement;
    }
  });

  // Use event delegation for prompt source radio buttons
  document.addEventListener("change", function (e) {
    var target = e.target;
    if (target && target.name === "prompt-source" && target.checked) {
      applyPromptSource(target.value);
      updatePromptFileNotice();
    }
  });

  if (promptTextInput) {
    promptTextInput.addEventListener("input", function () {
      promptUserEdited = true;
      promptEditRevision++;
      updatePromptFileNotice();
    });
  }

  if (addAttachmentBtn) {
    addAttachmentBtn.addEventListener("click", function () {
      vscode.postMessage({
        type: "pickAttachments",
        scope: getCurrentScopeValue(),
        existing: attachmentsState,
        taskId: editingTaskId || undefined,
        formGeneration: taskFormGeneration,
      });
    });
  }

  if (browseAttachmentBtn) {
    browseAttachmentBtn.addEventListener("click", function () {
      vscode.postMessage({
        type: "pickAttachments",
        scope: getCurrentScopeValue(),
        existing: attachmentsState,
        browse: true,
        taskId: editingTaskId || undefined,
        formGeneration: taskFormGeneration,
      });
    });
  }

  if (loadLatestPromptBtn) {
    loadLatestPromptBtn.addEventListener("click", function () {
      var preview = getActivePromptFilePreview();
      if (
        !promptTextInput ||
        !preview ||
        preview.source !== "file" ||
        typeof preview.prompt !== "string"
      ) {
        return;
      }
      var hasManualEdits =
        templatePromptBaseline !== null &&
        String(promptTextInput.value || "") !== templatePromptBaseline;
      function applyLatestPrompt() {
        var latestPreview = getActivePromptFilePreview();
        if (
          !latestPreview ||
          latestPreview.source !== "file" ||
          typeof latestPreview.prompt !== "string"
        ) {
          showFormError(strings.taskFormFileResultOutdated || "", 8000);
          return;
        }
        promptTextInput.value = latestPreview.prompt;
        setTemplatePromptBaseline(latestPreview.prompt);
        promptUserEdited = false;
        promptEditRevision++;
        markTaskFormDirty();
      }
      if (hasManualEdits || promptUserEdited) {
        requestTaskFormConfirmation("replacePrompt", applyLatestPrompt);
      } else {
        applyLatestPrompt();
      }
    });
  }

  if (openPromptFileBtn) {
    openPromptFileBtn.addEventListener("click", function () {
      if (!editingTaskId) return;
      var preview = getActivePromptFilePreview();
      if (!preview || !preview.canOpenPromptFile) return;
      vscode.postMessage({
        type: "openPromptFile",
        taskId: editingTaskId,
      });
    });
  }

  // Cron preset handling with null check
  if (cronPreset && cronExpression) {
    cronPreset.addEventListener("change", function () {
      if (cronPreset.value) {
        cronExpression.value = cronPreset.value;
      }
      updateCronPreview();
    });

    cronExpression.addEventListener("input", function () {
      cronPreset.value = "";
      updateCronPreview();
    });
  }

  function syncFriendlyFrequencySelection() {
    updateFriendlyVisibility();
    applyFriendlyCronSelection(false);
  }

  if (friendlyFrequency) {
    friendlyFrequency.addEventListener("change", function (e) {
      syncFriendlyFrequencySelection();
      if (e) e.__friendlyFrequencyHandled = true;
    });
  }

  // Some environments may miss direct events on the select; keep it in sync via delegation.
  document.addEventListener("change", function (e) {
    var target = e && e.target;
    if (target && target.id === "friendly-frequency") {
      if (!e.__friendlyFrequencyHandled) {
        syncFriendlyFrequencySelection();
      }
      return;
    }
    if (
      target &&
      [
        "friendly-interval",
        "friendly-minute",
        "friendly-hour",
        "friendly-dow",
        "friendly-dom",
      ].indexOf(target.id) !== -1
    ) {
      applyFriendlyCronSelection(false);
    }
  });

  document.addEventListener("input", function (e) {
    var target = e && e.target;
    if (target && target.id === "friendly-frequency") {
      updateFriendlyVisibility();
    }
  });

  if (friendlyGenerate) {
    friendlyGenerate.addEventListener("click", function () {
      var previousExpression = cronExpression ? cronExpression.value : "";
      if (
        applyFriendlyCronSelection(true) &&
        cronExpression.value !== previousExpression
      ) {
        markTaskFormDirty();
      }
    });
  }

  if (openGuruBtn) {
    openGuruBtn.addEventListener("click", function () {
      var expression = cronExpression ? cronExpression.value.trim() : "";
      if (!expression) {
        expression = "* * * * *";
      }
      if (splitCronLines(expression).length > 1) {
        showFormError(strings.cronPreviewMultipleExpressions || "", 5000);
        return;
      }
      var targetUrl = "https://crontab.guru/#" + encodeURIComponent(expression);
      window.open(targetUrl, "_blank");
    });
  }

  // Template selection with null check
  if (templateSelect) {
    templateSelect.addEventListener("change", function () {
      var selectedPath = templateSelect.value;
      setTemplatePromptBaseline(null);
      if (selectedPath) {
        if (selectedSkillRef) {
          selectedSkillRef = null;
          renderSkillOptions();
        }
        var sourceEl = document.querySelector(
          'input[name="prompt-source"]:checked',
        );
        var source = sourceEl ? sourceEl.value : "inline";
        requestTemplateLoad(selectedPath, source);
      } else {
        setTemplatePromptBaseline(null);
        clearTemplateLoading();
      }
    });
  }

  // Form submission with null checks
  if (taskForm) {
    taskForm.addEventListener(
      "invalid",
      function (event) {
        revealFieldForValidation(event.target);
      },
      true,
    );
    taskForm.addEventListener("submit", function (e) {
      e.preventDefault();

      var formErr = document.getElementById("form-error");
      if (formErr) {
        formErr.style.display = "none";
      }

      var taskNameEl = document.getElementById("task-name");
      var promptTextEl = document.getElementById("prompt-text");
      var scopeEl = document.querySelector('input[name="scope"]:checked');
      var promptSourceEl = document.querySelector(
        'input[name="prompt-source"]:checked',
      );
      var runFirstEl = document.getElementById("run-first");

      var promptSourceValue = getEffectivePromptSource();
      var radioPromptSource = promptSourceEl
        ? String(promptSourceEl.value || "inline")
        : "inline";

      // Preserve values if dropdown options are not loaded yet
      var agentValue = agentSelect ? agentSelect.value : "";
      if (editingTaskId && !agentValue && pendingAgentValue) {
        agentValue = pendingAgentValue;
      }
      var currentModelSelection = getCurrentModelSelection() || {
        model: pendingModelValue,
        modelName: pendingModelName,
        modelVendor: pendingModelVendor,
        modelFamily: pendingModelFamily,
        modelVersion: pendingModelVersion,
        modelReasoningEffort: pendingModelReasoningEffort,
      };
      var modelValue = currentModelSelection
        ? currentModelSelection.model || ""
        : "";
      var modelNameValue = currentModelSelection
        ? currentModelSelection.modelName || ""
        : "";
      var modelVendorValue = currentModelSelection
        ? currentModelSelection.modelVendor || ""
        : "";
      var modelFamilyValue = currentModelSelection
        ? currentModelSelection.modelFamily || ""
        : "";
      var modelVersionValue = currentModelSelection
        ? currentModelSelection.modelVersion || ""
        : "";
      var modelReasoningEffortValue = currentModelSelection
        ? currentModelSelection.modelReasoningEffort || ""
        : "";
      if (editingTaskId) {
        if (!modelNameValue && pendingModelName) {
          modelNameValue = pendingModelName;
        }
        if (!modelVendorValue && pendingModelVendor) {
          modelVendorValue = pendingModelVendor;
        }
        if (!modelFamilyValue && pendingModelFamily) {
          modelFamilyValue = pendingModelFamily;
        }
        if (!modelVersionValue && pendingModelVersion) {
          modelVersionValue = pendingModelVersion;
        }
        if (
          modelConfigurationState === undefined &&
          !modelReasoningEffortValue &&
          pendingModelReasoningEffort
        ) {
          modelReasoningEffortValue = pendingModelReasoningEffort;
        }
      }
      var promptPathValue = templateSelect ? templateSelect.value : "";
      if (
        promptSourceValue !== "inline" &&
        editingTaskId &&
        !promptPathValue &&
        pendingTemplatePath
      ) {
        promptPathValue = pendingTemplatePath;
      }

      var savedAllowedTimeStart = getSavedTaskField("allowedTimeStart", "");
      var savedAllowedTimeEnd = getSavedTaskField("allowedTimeEnd", "");
      var isAllowedTimeWindowEnabled = allowedTimeEnabledInput
        ? allowedTimeEnabledInput.checked
        : !!(
            (allowedTimeStartInput
              ? allowedTimeStartInput.value
              : savedAllowedTimeStart) ||
            (allowedTimeEndInput ? allowedTimeEndInput.value : savedAllowedTimeEnd)
          );

      var parsedRunAt =
        isOneTimeMode() && runAtInput && runAtInput.value
          ? new Date(runAtInput.value)
          : null;
      var runAtDateParts = parsedRunAt
        ? /^(\d{4})-(\d{2})-(\d{2})T/.exec(runAtInput.value)
        : null;
      if (
        parsedRunAt &&
        (!Number.isFinite(parsedRunAt.getTime()) ||
          (runAtDateParts &&
            (parsedRunAt.getFullYear() !== Number(runAtDateParts[1]) ||
              parsedRunAt.getMonth() + 1 !== Number(runAtDateParts[2]) ||
              parsedRunAt.getDate() !== Number(runAtDateParts[3]))))
      ) {
        failValidation(strings.invalidRunAt || "", runAtInput);
        return;
      }

      var taskData = {
        name: taskNameEl ? taskNameEl.value : "",
        prompt: promptTextEl ? promptTextEl.value : "",
        cronExpression:
          !isOneTimeMode() && cronExpression ? cronExpression.value : "",
        runAt: parsedRunAt
          ? parsedRunAt.toISOString()
          : editingTaskId && editingTaskSnapshot && editingTaskSnapshot.runAt
            ? ""
            : undefined,
        afterRun:
          isOneTimeMode() && afterRunSelect ? afterRunSelect.value : undefined,
        agent: agentValue,
        model: modelValue,
        modelName: modelNameValue,
        modelVendor: modelVendorValue,
        modelFamily: modelFamilyValue,
        modelVersion: modelVersionValue,
        agentHostModelId: agentHostModelSelect
          ? agentHostModelSelect.value
          : getSavedTaskField("agentHostModelId", ""),
        modelReasoningEffort: modelReasoningEffortValue,
        modelConfiguration:
          modelConfigurationState !== undefined
            ? copyModelConfigurationForForm(modelConfigurationState)
            : undefined,
        scope: scopeEl ? scopeEl.value : "workspace",
        promptSource: promptSourceValue,
        promptPath: promptPathValue,
        runFirstInOneMinute:
          !isOneTimeMode() && runFirstEl ? runFirstEl.checked : false,
        autoMode: autoModeInput
          ? autoModeInput.checked
          : getSavedTaskField("autoMode", editingTaskSnapshot ? false : defaultAutoMode) === true,
        allowOverlappingRuns: allowOverlappingRunsInput
          ? allowOverlappingRunsInput.checked
          : getSavedTaskField("allowOverlappingRuns", true) !== false,
        modelFallback: modelFallbackInput
          ? modelFallbackInput.checked
          : getSavedTaskField("modelFallback", false) === true,
        ...(modelFallbackInput && modelFallbackInput.checked
          ? { modelFallbackPolicy: getModelFallbackPolicyForSubmit() }
          : {}),
        preventAgentHostFallback: preventAgentHostFallbackInput
          ? preventAgentHostFallbackInput.checked
          : getSavedTaskField("preventAgentHostFallback", false) === true,
        useCopilotCli: getUseCopilotCliForSubmit(),
        allowSchedulerTools: allowSchedulerToolsInput
          ? allowSchedulerToolsInput.checked
          : getSavedTaskField("allowSchedulerTools", false) === true,
        timeout: getTimeoutForSubmit(),
        skillRef: getSelectedSkillRefForSubmit(promptSourceValue),
        chatSession: chatSessionSelect
          ? chatSessionSelect.value
          : getSavedTaskField("chatSession", "default"),
        agentHostWorkspaceMode: getAgentHostWorkspaceModeForSubmit(),
        targetChatId: targetChatSelect
          ? targetChatSelect.value
          : getSavedTaskField("targetChatId", ""),
        jitterSeconds: jitterSecondsInput
          ? boundedNumber(jitterSecondsInput.value || 0, 0, 1800, 0)
          : getSavedTaskField("jitterSeconds", defaultJitterSeconds),
        maxExecutionsPerDay: maxExecutionsPerDayInput
          ? boundedNumber(maxExecutionsPerDayInput.value || 0, 0, 100, 0)
          : getSavedTaskField("maxExecutionsPerDay", 0),
        allowedTimeStart:
          isAllowedTimeWindowEnabled
            ? String(
                (allowedTimeStartInput
                  ? allowedTimeStartInput.value
                  : savedAllowedTimeStart) || "",
              ).trim()
            : "",
        allowedTimeEnd:
          isAllowedTimeWindowEnabled
            ? String(
                (allowedTimeEndInput ? allowedTimeEndInput.value : savedAllowedTimeEnd) || "",
              ).trim()
            : "",
        attachments: attachmentsState.map(function (item) {
          return { source: item.source, path: item.path };
        }),
        enabled: editingTaskId ? editingTaskEnabled : true,
      };

      var nameValue = (taskData.name || "").trim();
      if (!nameValue) {
        failValidation(strings.taskNameRequired || "", taskNameEl);
        return;
      }

      var templateValue = (taskData.promptPath || "").trim();
      if (
        radioPromptSource !== "inline" &&
        promptSourceValue === "inline" &&
        !getSelectedSkillRefForSubmit("inline")
      ) {
        failValidation(
          strings.skillOrTemplateRequired || strings.templateRequired || "",
          skillSelect || templateSelect,
        );
        return;
      }
      if (promptSourceValue !== "inline" && !templateValue) {
        failValidation(strings.templateRequired || "", templateSelect);
        return;
      }

      if (
        promptSourceValue !== "inline" &&
        templateValue &&
        templateLoadingPath === templateValue
      ) {
        failValidation(
          strings.templateLoadingInProgress || strings.templateLoadError || "",
          templateSelect,
        );
        return;
      }

      if (promptSourceValue !== "inline" && templatePromptBaseline === null) {
        failValidation(
          strings.promptFileNotLoadedNote || strings.templateLoadError || "",
          templateSelect,
        );
        return;
      }

      var promptValue = (taskData.prompt || "").trim();
      if (!promptValue) {
        failValidation(
          strings.promptRequired || "",
          promptSourceValue === "inline" ? promptTextEl : templateSelect,
        );
        return;
      }

      var cronValue = (taskData.cronExpression || "").trim();
      if (isOneTimeMode() && !taskData.runAt) {
        failValidation(strings.labelRunOnceAt || "", runAtInput);
        return;
      }
      if (!isOneTimeMode() && !cronValue) {
        failValidation(
          strings.cronExpressionRequired || strings.invalidCronExpression || "",
          cronExpression,
        );
        return;
      }

      var isValidHHmm = function (value) {
        if (!value) return true;
        var m = /^(\d{2}):(\d{2})$/.exec(String(value));
        if (!m) return false;
        var hh = Number(m[1]);
        var mm = Number(m[2]);
        return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59;
      };
      if (
        taskData.allowedTimeStart &&
        !isValidHHmm(taskData.allowedTimeStart)
      ) {
        failValidation(
          strings.invalidTimeWindowFormat || "",
          allowedTimeStartInput,
        );
        return;
      }
      if (taskData.allowedTimeEnd && !isValidHHmm(taskData.allowedTimeEnd)) {
        failValidation(
          strings.invalidTimeWindowFormat || "",
          allowedTimeEndInput,
        );
        return;
      }

      clearInvalidField();
      pendingSubmit = true;
      if (submitBtn) submitBtn.disabled = true;

      var submittedTaskData = editingTaskId
        ? buildTaskUpdateData(taskData)
        : taskData;

      if (editingTaskId) {
        vscode.postMessage({
          type: "updateTask",
          taskId: editingTaskId,
          data: submittedTaskData,
        });
      } else {
        vscode.postMessage({
          type: "createTask",
          data: submittedTaskData,
        });
      }
    });
  }

  // Test button with null check
  if (testBtn) {
    testBtn.addEventListener("click", function () {
      var promptTextEl = document.getElementById("prompt-text");
      var prompt = promptTextEl ? promptTextEl.value : "";
      var agent = agentSelect
        ? agentSelect.value
        : getSavedTaskField("agent", "");
      if (editingTaskId && !agent && pendingAgentValue) {
        agent = pendingAgentValue;
      }
      var currentModelSelection = getCurrentModelSelection() || {
        model: pendingModelValue,
        modelName: pendingModelName,
        modelVendor: pendingModelVendor,
        modelFamily: pendingModelFamily,
        modelVersion: pendingModelVersion,
        modelReasoningEffort: pendingModelReasoningEffort,
      };
      var model = currentModelSelection
        ? currentModelSelection.model || ""
        : "";
      var normalizedPrompt = typeof prompt === "string" ? prompt.trim() : "";

      if (!normalizedPrompt) {
        failValidation(
          strings.promptRequired || "",
          getEffectivePromptSource() === "inline" ? promptTextEl : templateSelect,
        );
        return;
      }
      var workspaceMode = getAgentHostWorkspaceModeForSubmit();
      if (
        workspaceMode !== undefined &&
        workspaceMode !== "folder" &&
        workspaceMode !== "worktree"
      ) {
        failValidation(
          strings.agentHostWorkspaceModeInvalid || "",
          agentHostWorkspaceModeSelect,
        );
        return;
      }
      var chatSession = chatSessionSelect
        ? chatSessionSelect.value
        : getSavedTaskField("chatSession", "default");

      vscode.postMessage({
        type: "testPrompt",
        prompt: prompt,
        agent: agent,
        targetChatId: targetChatSelect
          ? targetChatSelect.value
          : getSavedTaskField("targetChatId", ""),
        agentHostWorkspaceMode: workspaceMode,
        chatSession:
          chatSession === "new" || chatSession === "continue"
            ? chatSession
            : undefined,
        model: model,
        modelName: currentModelSelection
          ? currentModelSelection.modelName || ""
          : "",
        modelVendor: currentModelSelection
          ? currentModelSelection.modelVendor || ""
          : "",
        modelFamily: currentModelSelection
          ? currentModelSelection.modelFamily || ""
          : "",
        modelVersion: currentModelSelection
          ? currentModelSelection.modelVersion || ""
          : "",
        agentHostModelId: agentHostModelSelect
          ? agentHostModelSelect.value
          : getSavedTaskField("agentHostModelId", ""),
        modelReasoningEffort: currentModelSelection
          ? currentModelSelection.modelReasoningEffort || ""
          : "",
        modelConfiguration:
          modelConfigurationState !== undefined
            ? copyModelConfigurationForForm(modelConfigurationState)
            : undefined,
        modelFallback: modelFallbackInput
          ? modelFallbackInput.checked
          : getSavedTaskField("modelFallback", false) === true,
        ...(modelFallbackInput && modelFallbackInput.checked
          ? { modelFallbackPolicy: getModelFallbackPolicyForSubmit() }
          : {}),
        preventAgentHostFallback: preventAgentHostFallbackInput
          ? preventAgentHostFallbackInput.checked
          : getSavedTaskField("preventAgentHostFallback", false) === true,
        useCopilotCli: getUseCopilotCliForSubmit(),
        allowSchedulerTools: allowSchedulerToolsInput
          ? allowSchedulerToolsInput.checked
          : getSavedTaskField("allowSchedulerTools", false) === true,
        timeout: getTimeoutForSubmit(),
        attachments: attachmentsState.map(function (item) {
          return { source: item.source, path: item.path };
        }),
      });
    });
  }

  // Refresh button with null check
  if (refreshBtn) {
    refreshBtn.addEventListener("click", function () {
      vscode.postMessage({ type: "refreshAgents" });
      vscode.postMessage({ type: "refreshPrompts" });
    });
  }

  // Dedicated agent definitions reload button (next to the agent picker)
  if (agentRefreshBtn) {
    agentRefreshBtn.addEventListener("click", function () {
      vscode.postMessage({ type: "refreshAgents" });
    });
  }

  if (chatRefreshBtn) {
    chatRefreshBtn.addEventListener("click", function () {
      if (targetChatNote) {
        targetChatNote.textContent = String(strings.targetChatLoading || "");
      }
      vscode.postMessage({ type: "refreshAgentHostChats" });
    });
  }

  if (agentHostModelSelect) {
    agentHostModelSelect.addEventListener("change", function () {
      agentHostBindingKey = agentHostModelSelect.value
        ? getAgentHostBindingKey(getAgentHostBindingSelection())
        : "";
      updateAgentHostModelOptions();
    });
  }
  if (modelFallbackInput) {
    modelFallbackInput.addEventListener("change", function () {
      updateModelFallbackControls();
    });
  }
  if (hostFallbackModelSelect) {
    hostFallbackModelSelect.addEventListener("change", function () {
      updateAgentHostModelOptions();
    });
  }
  if (agentHostModelRefresh) {
    agentHostModelRefresh.addEventListener("click", refreshAgentHostModels);
  }
  if (useCopilotCliInput) {
    useCopilotCliInput.addEventListener("change", updateCliControlVisibility);
  }
  if (advancedSettings) {
    advancedSettings.addEventListener("toggle", updateCliControlVisibility);
  }
  [
    agentHostWorkspaceModeSelect,
    useCopilotCliInput,
    targetChatSelect,
    modelSelect,
    modelVariantSelect,
  ].forEach(function (control) {
    if (control)
      control.addEventListener("change", updateAgentHostWorkspaceModeAvailability);
  });

  // Template refresh button (Create tab)
  if (templateRefreshBtn) {
    templateRefreshBtn.addEventListener("click", function () {
      vscode.postMessage({ type: "refreshPrompts" });

      // If a template is currently selected, re-load its content as well.
      var selectedPath = templateSelect ? templateSelect.value : "";
      var sourceEl = document.querySelector(
        'input[name="prompt-source"]:checked',
      );
      var source = sourceEl ? sourceEl.value : "inline";
      if (selectedPath && (source === "local" || source === "global")) {
        requestTemplateLoad(selectedPath, source);
      }
    });
  }

  // Task action delegation (single listener)
  function resolveActionTarget(node) {
    var el = node && node.nodeType === 3 ? node.parentElement : node;
    while (el && el !== document.body) {
      if (
        el.hasAttribute &&
        el.hasAttribute("data-action") &&
        el.hasAttribute("data-id")
      ) {
        return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  document.addEventListener("click", function (e) {
    var actionTarget = resolveActionTarget(e.target);
    if (!actionTarget) {
      return;
    }

    if (!taskList || !taskList.isConnected) {
      taskList = document.getElementById("task-list");
    }
    if (taskList && !taskList.contains(actionTarget)) {
      return;
    }

    var action = actionTarget.getAttribute("data-action");
    var taskId = actionTarget.getAttribute("data-id");
    if (!action || !taskId) {
      return;
    }

    var actionHandlers = {
      toggle: window.toggleTask,
      run: window.runTask,
      edit: window.editTask,
      copy: window.copyPrompt,
      duplicate: window.duplicateTask,
      move: window.moveTaskToCurrentWorkspace,
      delete: window.deleteTask,
    };

    var handler = actionHandlers[action];
    if (typeof handler === "function") {
      e.preventDefault();
      handler(taskId);
    }
  });

  // Render task list
  function renderTaskList(nextTasks) {
    if (Array.isArray(nextTasks)) {
      tasks = nextTasks.filter(Boolean);
    }
    prunePromptFilePreviews();

    if (!taskList || !taskList.isConnected) {
      taskList = document.getElementById("task-list");
    }

    var taskItems = Array.isArray(tasks) ? tasks.filter(Boolean) : [];
    var enabledCount = taskItems.filter(function (task) {
      return task && task.enabled;
    }).length;
    if (summaryTotal) {
      summaryTotal.textContent = String(taskItems.length);
    }
    if (summaryEnabled) {
      summaryEnabled.textContent = String(enabledCount);
    }
    if (summaryPaused) {
      summaryPaused.textContent = String(taskItems.length - enabledCount);
    }
    if (!taskList) return;

    var renderedTasks = "";

    function captureTaskGroupOpenState() {
      if (!taskList || typeof taskList.querySelectorAll !== "function") {
        return;
      }
      var groups = taskList.querySelectorAll(
        "details.task-group-collapsible[data-group]",
      );
      if (!groups || typeof groups.length !== "number") {
        return;
      }
      for (var i = 0; i < groups.length; i++) {
        var group = groups[i];
        if (!group || !group.getAttribute) {
          continue;
        }
        var key = group.getAttribute("data-group");
        if (!key) {
          continue;
        }
        taskGroupOpenState[key] = !!group.open;
      }
    }

    captureTaskGroupOpenState();

    function basename(p) {
      if (!p) return "";
      var s = String(p).replace(/[/\\]+$/, "");
      var parts = s.split(/[/\\]+/);
      return parts.length ? parts[parts.length - 1] || "" : s;
    }

    function buildEmptyState() {
      return (
        '<div class="surface empty-state">' +
        '<div class="empty-state-title">' +
        escapeHtml(strings.noTasksFound || "") +
        "</div>" +
        '<p class="empty-state-description">' +
        escapeHtml(strings.emptyStateDescription || "") +
        "</p>" +
        '<button type="button" class="btn-primary" data-open-create="true">' +
        escapeHtml(strings.actionNewTask || "") +
        "</button>" +
        "</div>"
      );
    }

    function getPromptSourceLabel(task) {
      var promptSourceValue =
        task && task.promptSource ? task.promptSource : "inline";
      if (promptSourceValue === "local") {
        return strings.labelPromptLocalFile || strings.labelPromptLocal || "";
      }
      if (promptSourceValue === "global") {
        return strings.labelPromptGlobalFile || strings.labelPromptGlobal || "";
      }
      var skill = normalizeSkillRefClient(task && task.skillRef);
      if (skill) {
        return skill.scope === "workspace"
          ? strings.labelPromptLocal || ""
          : strings.labelPromptGlobal || "";
      }
      return strings.labelPromptInline || "";
    }

    function getTaskChatSessionLabel(task) {
      if (!task || !task.chatSession) return "";
      if (task.chatSession === "continue") {
        return strings.labelChatSessionContinue || "";
      }
      return strings.labelChatSessionNew || "";
    }

    function getTaskTargetChatLabel(task) {
      if (!task || !task.targetChatId) return "";
      return String(task.targetChatTitle || strings.labelTargetChat || "");
    }

    function buildSection(title, count, content) {
      return (
        '<section class="task-section">' +
        '<div class="task-section-header">' +
        '<h2 class="task-section-title">' +
        escapeHtml(title) +
        "</h2>" +
        '<span class="task-section-count">' +
        escapeHtml(String(count)) +
        "</span>" +
        "</div>" +
        '<div class="task-group-inner">' +
        content.join("") +
        "</div>" +
        "</section>"
      );
    }

    function buildTaskCard(task) {
      if (!task || !task.id) {
        return null;
      }

      var enabled = task.enabled || false;
      var statusClass = enabled ? "enabled" : "disabled";
      var statusText = enabled ? strings.labelEnabled : strings.labelDisabled;
      var toggleTitle = enabled ? strings.actionDisable : strings.actionEnable;
      var nextRunDate = task.nextRun ? new Date(task.nextRun) : null;
      var nextRun =
        nextRunDate && !isNaN(nextRunDate.getTime())
          ? nextRunDate.toLocaleString(locale)
          : strings.labelNever;
      var lastRunDate = task.lastRun ? new Date(task.lastRun) : null;
      var lastRun =
        lastRunDate && !isNaN(lastRunDate.getTime())
          ? lastRunDate.toLocaleString(locale)
          : strings.labelNever;
      var livePreview = getPromptFilePreview(task);
      var promptText =
        livePreview && typeof livePreview.prompt === "string"
          ? livePreview.prompt
          : typeof task.prompt === "string"
            ? task.prompt
            : "";
      var promptPreview =
        promptText.length > 180
          ? promptText.substring(0, 180) + "..."
          : promptText;
      var cronSummary =
        task.scheduleSummary || getCronSummary(task.cronExpression || "");
      var cronText = escapeHtml(
        cronSummary || strings.labelFriendlyFallback || "",
      );
      var cronRaw = escapeAttr(task.runAt || task.cronExpression || "");
      var taskName = escapeHtml(task.name || "");
      var promptSourceLabel = getPromptSourceLabel(task);

      var scopeValue = task.scope || "workspace";
      var scopeLabel =
        scopeValue === "global"
          ? strings.labelScopeGlobal || ""
          : strings.labelScopeWorkspace || "";
      var wsPath = scopeValue === "workspace" ? task.workspacePath || "" : "";
      var wsName = wsPath ? basename(wsPath) : "";
      var inThisWorkspace =
        scopeValue === "global" ? true : isTaskInCurrentWorkspace(task);
      var section = "global";
      if (scopeValue === "workspace") {
        section = inThisWorkspace ? "this-workspace" : "other-workspace";
      }

      var otherWsLabel = strings.labelOtherWorkspaceShort || "";
      var thisWsLabel = strings.labelThisWorkspaceShort || "";
      var scopeInfo =
        scopeValue === "global"
          ? escapeHtml(scopeLabel)
          : escapeHtml(scopeLabel) + (wsName ? " • " + escapeHtml(wsName) : "");
      if (scopeValue === "workspace") {
        scopeInfo +=
          " • " + escapeHtml(inThisWorkspace ? thisWsLabel : otherWsLabel);
      }

      var taskDailyLimit = Number(task.maxExecutionsPerDay || 0);
      var hasTaskDailyLimit = isFinite(taskDailyLimit) && taskDailyLimit > 0;
      var taskChatSessionLabel = getTaskChatSessionLabel(task);
      var taskTargetChatLabel = getTaskTargetChatLabel(task);
      var timeStart = task.allowedTimeStart || "";
      var timeEnd = task.allowedTimeEnd || "";
      var timeWindowInfo =
        timeStart || timeEnd
          ? escapeHtml(strings.labelAllowedTimeWindow || "") +
            ": " +
            escapeHtml((timeStart || "--:--") + " - " + (timeEnd || "--:--"))
          : "";

      var taskIdEscaped = escapeAttr(task.id || "");

      var actionsHtml =
        '<button type="button" class="btn-primary action-chip" data-action="run" data-id="' +
        taskIdEscaped +
        '" title="' +
        escapeAttr(strings.actionRun) +
        '">' +
        escapeHtml(strings.actionRun) +
        "</button>" +
        '<button type="button" class="btn-secondary action-chip" data-action="edit" data-id="' +
        taskIdEscaped +
        '" title="' +
        escapeAttr(strings.actionEdit) +
        '">' +
        escapeHtml(strings.actionEdit) +
        "</button>" +
        '<button type="button" class="btn-secondary action-chip" data-action="toggle" data-id="' +
        taskIdEscaped +
        '" title="' +
        escapeAttr(toggleTitle) +
        '">' +
        escapeHtml(toggleTitle) +
        "</button>" +
        '<button type="button" class="btn-secondary action-chip" data-action="copy" data-id="' +
        taskIdEscaped +
        '" title="' +
        escapeAttr(strings.actionCopyPrompt) +
        '">' +
        escapeHtml(strings.actionCopyPrompt) +
        "</button>" +
        '<button type="button" class="btn-secondary action-chip" data-action="duplicate" data-id="' +
        taskIdEscaped +
        '" title="' +
        escapeAttr(strings.actionDuplicate) +
        '">' +
        escapeHtml(strings.actionDuplicate) +
        "</button>";

      if (scopeValue === "workspace" && !inThisWorkspace) {
        actionsHtml +=
          '<button type="button" class="btn-secondary action-chip" data-action="move" data-id="' +
          taskIdEscaped +
          '" title="' +
          escapeAttr(strings.actionMoveToCurrentWorkspace || "") +
          '">' +
          escapeHtml(strings.actionMoveToCurrentWorkspace || "") +
          "</button>";
      }

      if (scopeValue === "global" || inThisWorkspace) {
        actionsHtml +=
          '<button type="button" class="btn-danger action-chip" data-action="delete" data-id="' +
          taskIdEscaped +
          '" title="' +
          escapeAttr(strings.actionDelete) +
          '">' +
          escapeHtml(strings.actionDelete) +
          "</button>";
      }

      var metaHtml =
        '<span title="' +
        cronRaw +
        '">⏰ ' +
        cronText +
        "</span>" +
        (taskChatSessionLabel
          ? "<span>" +
            escapeHtml(strings.labelChatSession || "") +
            ": " +
            escapeHtml(taskChatSessionLabel) +
            "</span>"
          : "") +
        (taskTargetChatLabel
          ? "<span>" +
            escapeHtml(strings.labelTargetChat || "") +
            ": " +
            escapeHtml(taskTargetChatLabel) +
            "</span>"
          : "") +
        "<span>" +
        escapeHtml(strings.labelLastRun) +
        ": " +
        escapeHtml(lastRun) +
        "</span>" +
        "<span>" +
        escapeHtml(strings.labelPromptType) +
        ": " +
        escapeHtml(promptSourceLabel) +
        "</span>" +
        (livePreview
          ? "<span>" + escapeHtml(buildPromptFileMeta(livePreview)) + "</span>"
          : "") +
        (hasTaskDailyLimit
          ? "<span>" +
            escapeHtml(strings.labelMaxExecutionsPerDay || "") +
            ": " +
            escapeHtml(String(taskDailyLimit)) +
            "</span>"
          : "") +
        (timeWindowInfo ? "<span>" + timeWindowInfo + "</span>" : "") +
        "<span>" +
        scopeInfo +
        "</span>";

      var html =
        '<div class="task-card ' +
        (enabled ? "" : "disabled") +
        (scopeValue === "workspace" && !inThisWorkspace
          ? " other-workspace"
          : "") +
        '" data-id="' +
        taskIdEscaped +
        '">' +
        '<div class="task-header">' +
        '<div class="task-header-main">' +
        '<button type="button" class="task-title-button task-name" data-action="edit" data-id="' +
        taskIdEscaped +
        '">' +
        taskName +
        "</button>" +
        '<div class="task-status-row">' +
        '<span class="task-status ' +
        statusClass +
        '">' +
        escapeHtml(statusText) +
        "</span>" +
        '<span class="scope-badge">' +
        escapeHtml(scopeLabel) +
        "</span>" +
        (Array.isArray(task.attachments) && task.attachments.length > 0
          ? '<span class="scope-badge">' +
            escapeHtml(
              (strings.labelAttachments || "Attachments") +
                ": " +
                task.attachments.length,
            ) +
            "</span>"
          : "") +
        "</div>" +
        "</div>" +
        '<div class="task-next-run">' +
        '<span class="task-next-run-label">' +
        escapeHtml(strings.labelNextRun) +
        "</span>" +
        "<strong>" +
        escapeHtml(nextRun) +
        "</strong>" +
        "</div>" +
        "</div>" +
        '<div class="task-info">' +
        metaHtml +
        "</div>" +
        '<div class="task-prompt">' +
        escapeHtml(promptPreview) +
        "</div>" +
        '<div class="task-actions">' +
        actionsHtml +
        "</div>" +
        "</div>";

      return {
        html: html,
        section: section,
      };
    }

    if (taskItems.length === 0) {
      renderedTasks = buildEmptyState();
    } else {
      var thisWorkspaceCards = [];
      var globalCards = [];
      var otherWorkspaceCards = [];

      taskItems.forEach(function (task) {
        var card = buildTaskCard(task);
        if (!card || !card.html) {
          return;
        }
        if (card.section === "this-workspace") {
          thisWorkspaceCards.push(card.html);
          return;
        }
        if (card.section === "other-workspace") {
          otherWorkspaceCards.push(card.html);
          return;
        }
        globalCards.push(card.html);
      });

      if (thisWorkspaceCards.length > 0) {
        renderedTasks += buildSection(
          strings.labelThisWorkspaceShort || strings.labelScopeWorkspace || "",
          thisWorkspaceCards.length,
          thisWorkspaceCards,
        );
      }

      if (globalCards.length > 0) {
        var globalSectionLabel = strings.labelScopeGlobal || "";
        var globalSummaryText = globalSectionLabel
          ? globalSectionLabel + " (" + String(globalCards.length) + ")"
          : String(globalCards.length);
        var isGlobalGroupOpen = taskGroupOpenState.global !== false;

        renderedTasks +=
          '<details class="task-group-collapsible" data-group="global"' +
          (isGlobalGroupOpen ? " open" : "") +
          ">" +
          "<summary>" +
          escapeHtml(globalSummaryText) +
          "</summary>" +
          '<div class="task-group-inner">' +
          globalCards.join("") +
          "</div>" +
          "</details>";
      }

      if (otherWorkspaceCards.length > 0) {
        var otherWorkspaceSectionLabel = strings.labelOtherWorkspaceShort || "";
        var summaryText = otherWorkspaceSectionLabel
          ? otherWorkspaceSectionLabel +
            " (" +
            String(otherWorkspaceCards.length) +
            ")"
          : String(otherWorkspaceCards.length);
        var isOtherWorkspaceGroupOpen =
          !!taskGroupOpenState["other-workspaces"];

        renderedTasks +=
          '<details class="task-group-collapsible" data-group="other-workspaces"' +
          (isOtherWorkspaceGroupOpen ? " open" : "") +
          ">" +
          "<summary>" +
          escapeHtml(summaryText) +
          "</summary>" +
          '<div class="task-group-inner">' +
          otherWorkspaceCards.join("") +
          "</div>" +
          "</details>";
      }

      if (!renderedTasks) {
        renderedTasks = buildEmptyState();
      }
    }

    if (renderedTasks === lastRenderedTasksHtml) {
      return;
    }

    lastRenderedTasksHtml = renderedTasks;
    taskList.innerHTML = renderedTasks;
  }

  // Helper functions
  function escapeHtml(text) {
    if (text == null) return "";
    var div = document.createElement("div");
    div.textContent = String(text);
    return div.innerHTML;
  }

  function escapeAttr(text) {
    if (typeof text !== "string") text = String(text || "");
    return text
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  var dayNames = [
    strings.daySun || "",
    strings.dayMon || "",
    strings.dayTue || "",
    strings.dayWed || "",
    strings.dayThu || "",
    strings.dayFri || "",
    strings.daySat || "",
  ];

  function padNumber(value) {
    var num = parseInt(String(value), 10);
    if (isNaN(num)) num = 0;
    return num < 10 ? "0" + num : String(num);
  }

  function boundedNumber(value, min, max, fallback) {
    var num = parseInt(String(value), 10);
    if (isNaN(num)) {
      num = fallback;
    }
    num = Math.max(min, Math.min(max, num));
    return num;
  }

  function normalizeDow(value) {
    var normalized = String(value || "")
      .trim()
      .toLowerCase();
    if (/^\d+$/.test(normalized)) {
      var asNumber = parseInt(normalized, 10);
      if (asNumber === 7) asNumber = 0;
      if (asNumber >= 0 && asNumber <= 6) return asNumber;
    }

    var map = {
      sun: 0,
      mon: 1,
      tue: 2,
      wed: 3,
      thu: 4,
      fri: 5,
      sat: 6,
    };

    if (map.hasOwnProperty(normalized)) {
      return map[normalized];
    }

    return null;
  }

  function formatTime(hour, minute) {
    return padNumber(hour) + ":" + padNumber(minute);
  }

  function splitCronLines(expression) {
    return String(expression || "")
      .split(/\r?\n/)
      .map(function (line) {
        return line.trim();
      })
      .filter(Boolean);
  }

  function normalizeCronExpressionForCompare(expression) {
    return splitCronLines(expression).join("\n");
  }

  function formatIntervalLabel(totalMinutes) {
    if (totalMinutes % 60 === 0) {
      if (totalMinutes === 60) return strings.cronPreviewEveryHour || "";
      var tplHours = strings.cronPreviewEveryNHours || "";
      return tplHours ? tplHours.replace("{n}", String(totalMinutes / 60)) : "";
    }
    var tplMinutes = strings.cronPreviewEveryNMinutes || "";
    return tplMinutes ? tplMinutes.replace("{n}", String(totalMinutes)) : "";
  }

  function buildStrictIntervalCron(totalMinutes) {
    var minutes = Number(totalMinutes);
    if (!Number.isFinite(minutes) || Math.floor(minutes) !== minutes) return "";
    if (minutes <= 0 || minutes > 1440) return "";

    if (minutes < 60 && 60 % minutes === 0) {
      return "*/" + minutes + " * * * *";
    }
    if (minutes === 60) {
      return "0 * * * *";
    }
    if (minutes % 60 === 0) {
      var hours = minutes / 60;
      if (24 % hours === 0) {
        return "0 */" + hours + " * * *";
      }
    }
    if (1440 % minutes !== 0) {
      return "";
    }

    var minutesToHours = Object.create(null);
    for (var minuteOfDay = 0; minuteOfDay < 1440; minuteOfDay += minutes) {
      var hour = Math.floor(minuteOfDay / 60);
      var minute = minuteOfDay % 60;
      if (!minutesToHours[minute]) {
        minutesToHours[minute] = [];
      }
      minutesToHours[minute].push(hour);
    }

    var groups = [];
    var groupByHours = Object.create(null);
    var minuteKeys = Object.keys(minutesToHours).sort(function (a, b) {
      return Number(a) - Number(b);
    });
    for (var keyIndex = 0; keyIndex < minuteKeys.length; keyIndex++) {
      var minuteKey = minuteKeys[keyIndex];
      var hoursForMinute = minutesToHours[minuteKey];
      var key = hoursForMinute.join(",");
      if (!groupByHours[key]) {
        groupByHours[key] = { minutes: [], hours: hoursForMinute };
        groups.push(groupByHours[key]);
      }
      var minuteNumber = Number(minuteKey);
      if (groupByHours[key].minutes.indexOf(minuteNumber) === -1) {
        groupByHours[key].minutes.push(minuteNumber);
      }
    }

    return groups
      .map(function (group) {
        return group.minutes.join(",") + " " + group.hours.join(",") + " * * *";
      })
      .join("\n");
  }

  function getStrictIntervalSummary(expression) {
    var normalized = normalizeCronExpressionForCompare(expression);
    for (var i = 0; i < friendlyIntervalMinutes.length; i++) {
      var minutes = friendlyIntervalMinutes[i];
      if (
        normalizeCronExpressionForCompare(buildStrictIntervalCron(minutes)) ===
        normalized
      ) {
        return formatIntervalLabel(minutes);
      }
    }
    return "";
  }

  function getCronSummary(expression) {
    var fallback = strings.labelFriendlyFallback || "";
    var expr = (expression || "").trim();
    if (!expr) return fallback;

    var strictIntervalSummary = getStrictIntervalSummary(expr);
    if (strictIntervalSummary) return strictIntervalSummary;

    var lines = splitCronLines(expr);
    if (lines.length > 1) {
      return strings.cronPreviewMultipleExpressions || fallback;
    }

    var parts = expr.split(/\s+/);
    if (parts.length !== 5) {
      return fallback;
    }

    var minute = parts[0];
    var hour = parts[1];
    var dom = parts[2];
    var mon = parts[3];
    var dow = parts[4];

    var isNumber = function (value) {
      return /^\d+$/.test(String(value));
    };
    var dowLower = String(dow || "").toLowerCase();
    var isWeekdays = dowLower === "1-5" || dowLower === "mon-fri";
    var everyN = /^\*\/(\d+)$/.exec(minute);

    if (everyN && hour === "*" && dom === "*" && mon === "*" && dow === "*") {
      var tplEveryN = strings.cronPreviewEveryNMinutes || "";
      return tplEveryN ? tplEveryN.replace("{n}", String(everyN[1])) : fallback;
    }

    if (
      isNumber(minute) &&
      hour === "*" &&
      dom === "*" &&
      mon === "*" &&
      dow === "*"
    ) {
      var tplHourly = strings.cronPreviewHourlyAtMinute || "";
      return tplHourly ? tplHourly.replace("{m}", String(minute)) : fallback;
    }

    if (
      isNumber(minute) &&
      isNumber(hour) &&
      dom === "*" &&
      mon === "*" &&
      dow === "*"
    ) {
      var tplDaily = strings.cronPreviewDailyAt || "";
      var t = formatTime(hour, minute);
      return tplDaily ? tplDaily.replace("{t}", String(t)) : fallback;
    }

    if (
      isNumber(minute) &&
      isNumber(hour) &&
      dom === "*" &&
      mon === "*" &&
      isWeekdays
    ) {
      var tplWeekdays = strings.cronPreviewWeekdaysAt || "";
      var t = formatTime(hour, minute);
      return tplWeekdays ? tplWeekdays.replace("{t}", String(t)) : fallback;
    }

    var dowValue = normalizeDow(dow);
    if (
      isNumber(minute) &&
      isNumber(hour) &&
      dom === "*" &&
      mon === "*" &&
      dowValue !== null
    ) {
      var dayLabel = dayNames[dowValue] || String(dowValue);
      var tplWeekly = strings.cronPreviewWeeklyOnAt || "";
      var t = formatTime(hour, minute);
      return tplWeekly
        ? tplWeekly.replace("{d}", String(dayLabel)).replace("{t}", String(t))
        : fallback;
    }

    if (
      isNumber(minute) &&
      isNumber(hour) &&
      isNumber(dom) &&
      mon === "*" &&
      dow === "*"
    ) {
      var tplMonthly = strings.cronPreviewMonthlyOnAt || "";
      var t = formatTime(hour, minute);
      return tplMonthly
        ? tplMonthly.replace("{dom}", String(dom)).replace("{t}", String(t))
        : fallback;
    }

    return fallback;
  }

  function updateCronPreview() {
    if (!cronPreviewText || !cronExpression) return;
    var expression = cronExpression.value || "";
    cronPreviewText.textContent = getCronSummary(expression);
    if (openGuruBtn) {
      var hasMultipleLines = splitCronLines(expression).length > 1;
      openGuruBtn.disabled = hasMultipleLines;
      openGuruBtn.title = hasMultipleLines
        ? strings.cronPreviewMultipleExpressions || ""
        : strings.labelOpenInGuru || "";
    }
  }

  function updateFriendlyVisibility() {
    var selection = friendlyFrequency ? friendlyFrequency.value : "";
    var fields = [];
    switch (selection) {
      case "every-n":
        fields = ["interval"];
        break;
      case "hourly":
        fields = ["minute"];
        break;
      case "daily":
        fields = ["hour", "minute"];
        break;
      case "weekly":
        fields = ["dow", "hour", "minute"];
        break;
      case "monthly":
        fields = ["dom", "hour", "minute"];
        break;
      default:
        fields = [];
    }

    var friendlyFields = document.querySelectorAll(".friendly-field");
    for (var i = 0; i < friendlyFields.length; i++) {
      var el = friendlyFields[i];
      if (!el || !el.getAttribute) continue;
      var fieldName = el.getAttribute("data-field");
      if (fields.indexOf(fieldName) !== -1) {
        if (el.classList) el.classList.add("visible");
        if (el.style) el.style.display = "block";
      } else {
        if (el.classList) el.classList.remove("visible");
        rescueFocusFrom(el, friendlyFrequency);
        if (el.style) el.style.display = "none";
      }
    }
  }

  function buildFriendlyCronExpression(values) {
    var source = values || {};
    var selection = source.selection || "";
    var expr = "";

    switch (selection) {
      case "every-n": {
        var interval = boundedNumber(source.interval, 1, 1440, 20);
        expr = buildStrictIntervalCron(interval);
        if (!expr) {
          return null;
        }
        break;
      }
      case "hourly": {
        var minuteValue = boundedNumber(source.minute, 0, 59, 0);
        expr = minuteValue + " * * * *";
        break;
      }
      case "daily": {
        var dailyMinute = boundedNumber(source.minute, 0, 59, 0);
        var dailyHour = boundedNumber(source.hour, 0, 23, 9);
        expr = dailyMinute + " " + dailyHour + " * * *";
        break;
      }
      case "weekly": {
        var weeklyMinute = boundedNumber(source.minute, 0, 59, 0);
        var weeklyHour = boundedNumber(source.hour, 0, 23, 9);
        var dowValue = boundedNumber(source.dow, 0, 6, 1);
        expr = weeklyMinute + " " + weeklyHour + " * * " + dowValue;
        break;
      }
      case "monthly": {
        var monthlyMinute = boundedNumber(source.minute, 0, 59, 0);
        var monthlyHour = boundedNumber(source.hour, 0, 23, 9);
        var domValue = boundedNumber(source.dom, 1, 28, 1);
        expr = monthlyMinute + " " + monthlyHour + " " + domValue + " * *";
        break;
      }
      default:
        return null;
    }

    return expr;
  }

  function getFriendlyCronValues() {
    return {
      selection: friendlyFrequency ? friendlyFrequency.value : "",
      interval: friendlyInterval ? friendlyInterval.value : "",
      minute: friendlyMinute ? friendlyMinute.value : "",
      hour: friendlyHour ? friendlyHour.value : "",
      dow: friendlyDow ? friendlyDow.value : "",
      dom: friendlyDom ? friendlyDom.value : "",
    };
  }

  function applyFriendlyCronSelection(showErrors) {
    if (!friendlyFrequency || !cronExpression) return false;
    var values = getFriendlyCronValues();
    var expr = buildFriendlyCronExpression(values);
    if (!expr) {
      if (showErrors && values.selection === "every-n") {
        showFormError(strings.labelUnsupportedInterval || "", 5000);
      }
      return false;
    }
    cronExpression.value = expr;
    if (cronPreset) cronPreset.value = "";
    updateCronPreview();
    return true;
  }

  function resetForm() {
    modelConfigurationState = {};
    if (taskForm) taskForm.reset();
    collapseAdvancedSettings();
    updateScheduleMode();
    setEditingMode(null);
    clearInvalidField();
    setTemplatePromptBaseline(null);
    clearTemplateLoading();
    pendingAgentValue = "";
    clearPendingModelSelection();
    pendingTemplatePath = "";
    editingTaskEnabled = true;
    editingTaskSnapshot = null;
    editingTaskNormalizedSnapshot = null;
    clearUnavailableModelOptions(modelSelect);
    clearModelVariantOptions();
    updateModelOptions(null);
    updateModelSelectionStatus();
    applyPromptSource("inline");
    selectedSkillRef = null;
    renderSkillOptions();
    setAttachments([]);
    announceAttachmentStatus("");
    if (friendlyFrequency) friendlyFrequency.value = "";
    if (jitterSecondsInput)
      jitterSecondsInput.value = String(defaultJitterSeconds);
    if (maxExecutionsPerDayInput) {
      maxExecutionsPerDayInput.value = "0";
    }
    if (allowedTimeStartInput) {
      allowedTimeStartInput.value = "";
    }
    if (allowedTimeEndInput) {
      allowedTimeEndInput.value = "";
    }
    setAllowedTimeWindowEnabled(false, false);
    if (autoModeInput) autoModeInput.checked = defaultAutoMode;
    if (allowOverlappingRunsInput) allowOverlappingRunsInput.checked = true;
    if (preventAgentHostFallbackInput)
      preventAgentHostFallbackInput.checked = false;
    setAgentHostModelSelection("", null);
    setModelFallbackSelection(null);
    if (useCopilotCliInput) useCopilotCliInput.checked = false;
    if (allowSchedulerToolsInput) allowSchedulerToolsInput.checked = false;
    setTaskTimeoutSelection(undefined);
    if (chatSessionSelect) {
      chatSessionSelect.value = "default";
    }
    if (targetChatSelect) targetChatSelect.value = "";
    setAgentHostWorkspaceModeSelection(undefined);
    var defaultScopeInput = document.querySelector(
      'input[name="scope"][value="' + defaultScope + '"]',
    );
    if (defaultScopeInput) {
      defaultScopeInput.checked = true;
    }
    updateCliControlVisibility();
    updateChatSessionDefaultNote();
    updateFriendlyVisibility();
    updateCronPreview();
    updatePromptFileNotice();
    resetTaskFormTracking();
  }

  function applyUpdatedDefaultsToCreateForm() {
    updateChatSessionDefaultNote();

    if (editingTaskId) {
      return;
    }

    if (autoModeInput) autoModeInput.checked = defaultAutoMode;
    if (jitterSecondsInput) {
      jitterSecondsInput.value = String(defaultJitterSeconds);
    }

    var defaultScopeInput = document.querySelector(
      'input[name="scope"][value="' + defaultScope + '"]',
    );
    if (defaultScopeInput) {
      defaultScopeInput.checked = true;
    }
  }

  function updateAgentOptions() {
    if (!agentSelect) return;
    var items = Array.isArray(agents) ? agents : [];
    if (items.length === 0) {
      var noText = strings.placeholderNoAgents || "";
      agentSelect.innerHTML =
        '<option value="">' + escapeHtml(noText) + "</option>";
    } else {
      var selectText = strings.placeholderSelectAgent || "";
      var placeholder =
        '<option value="">' + escapeHtml(selectText) + "</option>";
      agentSelect.innerHTML =
        placeholder +
        items
          .map(function (a) {
            return (
              '<option value="' +
              escapeAttr(a.id) +
              '">' +
              escapeHtml(a.name) +
              "</option>"
            );
          })
          .join("");
    }
  }

  function updateTemplateOptions(source, selectedPath) {
    if (!templateSelect) return;
    selectedPath = selectedPath || "";
    var templates = Array.isArray(promptTemplates) ? promptTemplates : [];
    var filtered = templates.filter(function (t) {
      return t.source === source;
    });
    var selectText = strings.placeholderSelectTemplate || "";
    var placeholder =
      '<option value="">' + escapeHtml(selectText) + "</option>";
    templateSelect.innerHTML =
      placeholder +
      filtered
        .map(function (t) {
          var displayName = t.displayName || t.name || "";
          return (
            '<option value="' +
            escapeAttr(t.path) +
            '">' +
            escapeHtml(displayName) +
            "</option>"
          );
        })
        .join("");

    if (!selectedPath) {
      templateSelect.value = "";
      return;
    }

    templateSelect.value = selectedPath;
    if (templateSelect.value !== selectedPath) {
      templateSelect.value = "";
    }
  }

  function skillKey(skill) {
    return skill.scope + "|" + skill.root + "|" + skill.name;
  }

  function normalizeSkillRefClient(ref) {
    if (
      !ref ||
      typeof ref.name !== "string" ||
      !ref.name ||
      (ref.scope !== "workspace" && ref.scope !== "user") ||
      typeof ref.root !== "string" ||
      !ref.root
    ) {
      return null;
    }
    return { name: ref.name, scope: ref.scope, root: ref.root };
  }

  function promptInvokesSkill(text, name) {
    var trimmed = String(text || "")
      .replace(/^\uFEFF/, "")
      .replace(/^\s+/, "");
    if (trimmed.indexOf("/" + name) !== 0) return false;
    var next = trimmed.charAt(name.length + 1);
    return next === "" || /\s/.test(next);
  }

  function getSelectedSkillRefForSubmit(source) {
    if (
      source !== "inline" ||
      !selectedSkillRef ||
      !promptInvokesSkill(
        promptTextInput ? promptTextInput.value : "",
        selectedSkillRef.name,
      )
    ) {
      return null;
    }
    return {
      name: selectedSkillRef.name,
      scope: selectedSkillRef.scope,
      root: selectedSkillRef.root,
    };
  }

  function getSkillScopeFilter() {
    var checked = document.querySelector('input[name="prompt-source"]:checked');
    var radio = checked ? checked.value : "inline";
    return radio === "local" ? "workspace" : radio === "global" ? "user" : "";
  }

  function getVisibleSkills() {
    var showAll = !!(skillShowAllInput && skillShowAllInput.checked);
    var selectedKey = selectedSkillRef ? skillKey(selectedSkillRef) : "";
    var scope = getSkillScopeFilter();
    return skillTemplates.filter(function (skill) {
      var isSelected = skillKey(skill) === selectedKey;
      if (scope && skill.scope !== scope && !isSelected) return false;
      return showAll || skill.explicit || isSelected;
    });
  }

  function skillScopeLabel(skill) {
    return skill.scope === "workspace"
      ? strings.skillScopeWorkspace || "workspace"
      : strings.skillScopeUser || "user";
  }

  function updateSkillDetail() {
    if (!skillDetail) return;
    var skill = null;
    if (selectedSkillRef) {
      var key = skillKey(selectedSkillRef);
      skill =
        skillTemplates.find(function (item) {
          return skillKey(item) === key;
        }) || null;
    }
    var parts = [];
    if (skill) {
      parts.push(
        skill.explicit
          ? strings.skillKindExplicit || ""
          : strings.skillKindAuto || "",
      );
    }
    if (skill && skill.description) parts.push(skill.description);
    if (skill && skill.argumentHint) parts.push(skill.argumentHint);
    parts = parts.filter(Boolean);
    skillDetail.textContent = parts.join(" — ");
    skillDetail.style.display = parts.length > 0 ? "block" : "none";
  }

  function updateSkillGroupVisibility(source) {
    if (!skillSelectGroup) return;
    var currentSource = source;
    if (!currentSource) {
      var checked = document.querySelector(
        'input[name="prompt-source"]:checked',
      );
      currentSource = checked ? checked.value : "inline";
    }
    var show =
      skillsEnabled &&
      (currentSource !== "inline" ||
        skillTemplates.length > 0 ||
        !!selectedSkillRef);
    if (!show && skillSelectGroup.style.display !== "none") {
      rescueFocusFrom(skillSelectGroup, promptTextInput);
    }
    skillSelectGroup.style.display = show ? "block" : "none";
  }

  function renderSkillOption(skill) {
    return (
      '<option value="' +
      escapeAttr(skillKey(skill)) +
      '">' +
      escapeHtml("/" + skill.name + " (" + skillScopeLabel(skill) + ")") +
      "</option>"
    );
  }

  // Both kinds listed together get headings; a single kind stays a flat list.
  function renderSkillOptionList(skills) {
    var explicitSkills = skills.filter(function (skill) {
      return skill.explicit;
    });
    var otherSkills = skills.filter(function (skill) {
      return !skill.explicit;
    });
    if (explicitSkills.length === 0 || otherSkills.length === 0) {
      return skills.map(renderSkillOption).join("");
    }
    return (
      '<optgroup label="' +
      escapeAttr(strings.skillGroupExplicit || "") +
      '">' +
      explicitSkills.map(renderSkillOption).join("") +
      "</optgroup>" +
      '<optgroup label="' +
      escapeAttr(strings.skillGroupAuto || "") +
      '">' +
      otherSkills.map(renderSkillOption).join("") +
      "</optgroup>"
    );
  }

  function renderSkillOptions() {
    if (!skillSelect) return;
    var currentKey = selectedSkillRef ? skillKey(selectedSkillRef) : "";
    var visibleSkills = getVisibleSkills();
    var placeholder =
      visibleSkills.length === 0 && getSkillScopeFilter()
        ? strings.skillListEmpty || ""
        : strings.placeholderSelectSkill || "";
    skillSelect.innerHTML =
      '<option value="">' +
      escapeHtml(placeholder) +
      "</option>" +
      renderSkillOptionList(visibleSkills);
    skillSelect.value = currentKey;
    if (skillSelect.value !== currentKey) {
      skillSelect.value = "";
    }
    updateSkillDetail();
    updateSkillGroupVisibility();
  }

  // Puts /<name> at the start of the prompt, replacing an earlier skill command only.
  function applySkillToPrompt(name) {
    if (!promptTextInput) return;
    var text = promptTextInput.value || "";
    var leading = /^\s*/.exec(text)[0];
    var rest = text.slice(leading.length);
    var match = LEADING_SLASH_COMMAND.exec(rest);
    var isKnownSkill =
      !!match &&
      skillTemplates.some(function (skill) {
        return "/" + skill.name === match[0];
      });
    var tail = isKnownSkill
      ? rest.slice(match[0].length).replace(/^[ \t]+/, "")
      : rest;
    promptTextInput.value = "/" + name + (tail ? " " + tail : " ");
    promptTextInput.dispatchEvent(new Event("input", { bubbles: true }));
  }

  // Prompt files are the older way to reuse a prompt; the list stays hidden when there are none.
  function updateTemplateGroupVisibility(source) {
    if (!templateSelectGroup) return;
    var hasFiles =
      Array.isArray(promptTemplates) &&
      promptTemplates.some(function (t) {
        return t.source === source;
      });
    var show =
      (source === "local" || source === "global") &&
      (hasFiles ||
        !skillsEnabled ||
        !!(templateSelect && templateSelect.value) ||
        !!pendingTemplatePath);
    if (!show && templateSelectGroup.style.display !== "none") {
      rescueFocusFrom(
        templateSelectGroup,
        document.querySelector('input[name="prompt-source"]:checked'),
      );
    }
    templateSelectGroup.style.display = show ? "block" : "none";
  }

  function applyPromptSource(source, keepSelection) {
    var effectiveSource = source || "inline";
    var selectedPath =
      keepSelection && templateSelect ? templateSelect.value : "";

    if (effectiveSource === "inline") {
      setTemplatePromptBaseline(null);
      clearTemplateLoading();
      updateTemplateGroupVisibility(effectiveSource);
      if (promptGroup) promptGroup.style.display = "block";
      if (!keepSelection && templateSelect) {
        templateSelect.value = "";
      }
      renderSkillOptions();
      updatePromptFileNotice();
      return;
    }

    if (!templateSelectGroup) {
      console.warn(
        "[CopilotScheduler] Template select group missing; template selection is disabled.",
      );
    }
    if (promptGroup) promptGroup.style.display = "block";
    updateTemplateOptions(effectiveSource, selectedPath);
    updateTemplateGroupVisibility(effectiveSource);
    if (!selectedPath) {
      setTemplatePromptBaseline(null);
      clearTemplateLoading();
    }
    renderSkillOptions();
    updatePromptFileNotice();
  }

  // Initialize dropdowns with cached data
  updateAgentOptions();
  updateModelOptions(null);
  updateModelExperimentalNote();
  var initialPromptSource = document.querySelector(
    'input[name="prompt-source"]:checked',
  );
  if (initialPromptSource) {
    applyPromptSource(initialPromptSource.value);
  }
  if (skillShowAllInput) {
    skillShowAllInput.checked = initialData.skillShowAll === true;
    skillShowAllInput.addEventListener("change", renderSkillOptions);
  }
  if (skillSelect) {
    skillSelect.addEventListener("change", function () {
      var key = skillSelect.value;
      if (!key) {
        selectedSkillRef = null;
        updateSkillDetail();
        return;
      }
      var skill = skillTemplates.find(function (item) {
        return skillKey(item) === key;
      });
      if (!skill) return;
      selectedSkillRef = {
        name: skill.name,
        scope: skill.scope,
        root: skill.root,
      };
      // A skill replaces a chosen prompt file: the task stops following the file.
      if (templateSelect && (templateSelect.value || pendingTemplatePath)) {
        templateSelect.value = "";
        pendingTemplatePath = "";
        clearTemplateLoading();
        setTemplatePromptBaseline(null);
      }
      applySkillToPrompt(skill.name);
      updateSkillDetail();
      updatePromptFileNotice();
    });
  }
  if (promptTextInput) {
    promptTextInput.addEventListener("input", function () {
      if (
        selectedSkillRef &&
        !promptInvokesSkill(promptTextInput.value, selectedSkillRef.name)
      ) {
        selectedSkillRef = null;
        if (skillSelect) skillSelect.value = "";
        updateSkillDetail();
      }
    });
  }
  renderSkillOptions();
  updateCliControlVisibility();
  updateChatSessionDefaultNote();
  updateFriendlyVisibility();
  updateCronPreview();

  // Global functions for onclick handlers
  window.runTask = function (id) {
    vscode.postMessage({ type: "runTask", taskId: id });
  };

  function selectHasOptionValue(selectEl, value) {
    if (!selectEl || !value) return false;
    var opts = selectEl.options;
    if (!opts || typeof opts.length !== "number") return false;
    for (var i = 0; i < opts.length; i++) {
      var opt = opts[i];
      if (opt && opt.value === value) return true;
    }
    return false;
  }

  window.editTask = function (id) {
    var taskListArray = Array.isArray(tasks) ? tasks : [];
    var task = taskListArray.find(function (t) {
      return t && t.id === id;
    });
    if (!task) {
      showFormError(strings.taskNotFound || "", 8000);
      return;
    }
    editingTaskSnapshot = Object.assign({}, task);
    editingTaskNormalizedSnapshot = normalizeTaskForEditDiff(task);
    collapseAdvancedSettings();

    var canDeleteInEdit =
      task.scope === "global" || isTaskInCurrentWorkspace(task);
    setEditingMode(id, { canDelete: canDeleteInEdit });
    var taskNameEl = document.getElementById("task-name");
    var promptTextEl = document.getElementById("prompt-text");
    if (taskNameEl) taskNameEl.value = task.name || "";
    if (promptTextEl)
      promptTextEl.value = typeof task.prompt === "string" ? task.prompt : "";
    setAttachments(task.attachments);
    announceAttachmentStatus("");
    if (cronExpression) cronExpression.value = task.cronExpression || "";
    var scheduleMode = document.querySelector(
      'input[name="schedule-mode"][value="' +
        (task.runAt ? "once" : "cron") +
        '"]',
    );
    if (scheduleMode) scheduleMode.checked = true;
    if (runAtInput) {
      var runAtDate = task.runAt ? new Date(task.runAt) : null;
      runAtInput.value =
        runAtDate && !isNaN(runAtDate.getTime())
          ? new Date(
              runAtDate.getTime() - runAtDate.getTimezoneOffset() * 60000,
            )
              .toISOString()
              .slice(0, 16)
          : "";
    }
    if (afterRunSelect) afterRunSelect.value = task.afterRun || "disable";
    updateScheduleMode();
    if (cronPreset) cronPreset.value = "";
    if (friendlyFrequency) friendlyFrequency.value = "";
    updateFriendlyVisibility();
    updateCronPreview();

    // Restore agent/model — if options not loaded yet, store as pending
    pendingAgentValue = task.agent || "";
    pendingModelValue = task.model || "";
    pendingModelName = task.modelName || "";
    pendingModelVendor = task.modelVendor || "";
    pendingModelFamily = task.modelFamily || "";
    pendingModelVersion = task.modelVersion || "";
    pendingModelReasoningEffort = task.modelReasoningEffort || "";
    modelConfigurationState = copyModelConfigurationForForm(
      task.modelConfiguration,
    );
    if (agentSelect) {
      if (
        pendingAgentValue &&
        selectHasOptionValue(agentSelect, pendingAgentValue)
      ) {
        agentSelect.value = pendingAgentValue;
        pendingAgentValue = "";
      } else if (pendingAgentValue) {
        // Option not yet loaded — will be applied when updateAgents arrives
        agentSelect.value = "";
      }
    }
    if (modelSelect && (pendingModelValue || pendingModelName)) {
      var requestedModelSelection = {
        model: pendingModelValue,
        modelName: pendingModelName,
        modelVendor: pendingModelVendor,
        modelFamily: pendingModelFamily,
        modelVersion: pendingModelVersion,
        modelReasoningEffort: pendingModelReasoningEffort,
        modelConfiguration: task.modelConfiguration,
      };
      applyModelSelection({
        model: requestedModelSelection.model,
        modelName: requestedModelSelection.modelName,
        modelVendor: requestedModelSelection.modelVendor,
        modelFamily: requestedModelSelection.modelFamily,
        modelVersion: requestedModelSelection.modelVersion,
        modelReasoningEffort: requestedModelSelection.modelReasoningEffort,
        modelConfiguration: requestedModelSelection.modelConfiguration,
      });
      var appliedModelSelection = getCurrentModelSelection();
      if (appliedModelSelection) {
        var hiddenReasoningEffort =
          requestedModelSelection.modelReasoningEffort &&
          !appliedModelSelection.modelReasoningEffort
            ? requestedModelSelection.modelReasoningEffort
            : "";
        clearPendingModelSelection();
        pendingModelReasoningEffort = hiddenReasoningEffort;
      }
    }
    setAgentHostModelSelection(task.agentHostModelId, {
      model: task.model,
      modelVendor: task.modelVendor,
      modelFamily: task.modelFamily,
      modelVersion: task.modelVersion,
    });
    setModelFallbackSelection(task);
    editingTaskEnabled = task.enabled !== false;
    var scopeValue = task.scope || "workspace";
    var scopeRadio = document.querySelector(
      'input[name="scope"][value="' + scopeValue + '"]',
    );
    if (scopeRadio) {
      scopeRadio.checked = true;
    }
    var sourceValue = task.promptSource || "inline";
    var normalizedTaskSkill = normalizeSkillRefClient(task.skillRef);
    // A skill is stored as an inline prompt; show it under the radio of its location.
    var radioValue =
      sourceValue === "inline" && normalizedTaskSkill
        ? normalizedTaskSkill.scope === "workspace"
          ? "local"
          : "global"
        : sourceValue;
    var sourceRadio = document.querySelector(
      'input[name="prompt-source"][value="' + radioValue + '"]',
    );
    if (sourceRadio) {
      sourceRadio.checked = true;
    }

    applyPromptSource(radioValue, true);
    pendingTemplatePath = task.promptPath || "";
    if (templateSelect) {
      if (
        pendingTemplatePath &&
        selectHasOptionValue(templateSelect, pendingTemplatePath)
      ) {
        templateSelect.value = pendingTemplatePath;
        pendingTemplatePath = "";
      } else if (pendingTemplatePath) {
        templateSelect.value = "";
      }
    }

    updateTemplateGroupVisibility(radioValue);

    if (sourceValue === "inline") {
      setTemplatePromptBaseline(null);
    } else if (promptTextEl) {
      // Re-establish baseline after applyPromptSource(), which may clear it
      // when template options are being refreshed.
      setTemplatePromptBaseline(String(promptTextEl.value || ""));
    }
    selectedSkillRef = normalizeSkillRefClient(task.skillRef);
    renderSkillOptions();

    if (jitterSecondsInput) {
      jitterSecondsInput.value = String(
        task.jitterSeconds ?? defaultJitterSeconds,
      );
    }
    if (maxExecutionsPerDayInput) {
      maxExecutionsPerDayInput.value = String(task.maxExecutionsPerDay ?? 0);
    }
    if (allowedTimeStartInput) {
      allowedTimeStartInput.value = task.allowedTimeStart || "";
    }
    if (allowedTimeEndInput) {
      allowedTimeEndInput.value = task.allowedTimeEnd || "";
    }
    setAllowedTimeWindowEnabled(
      !!(task.allowedTimeStart || task.allowedTimeEnd),
      false,
    );

    // Clear "run first" checkbox in edit mode (not applicable for existing tasks)
    var runFirstEl = document.getElementById("run-first");
    if (runFirstEl) runFirstEl.checked = false;

    if (autoModeInput) {
      autoModeInput.checked = task.autoMode === true;
    }
    if (allowOverlappingRunsInput) {
      allowOverlappingRunsInput.checked = task.allowOverlappingRuns !== false;
    }
    if (preventAgentHostFallbackInput) {
      preventAgentHostFallbackInput.checked =
        task.preventAgentHostFallback === true;
    }
    if (useCopilotCliInput) {
      useCopilotCliInput.checked = task.useCopilotCli === true;
    }
    if (allowSchedulerToolsInput) {
      allowSchedulerToolsInput.checked = task.allowSchedulerTools === true;
    }
    setTaskTimeoutSelection(task.timeout);
    updateCliControlVisibility();
    if (chatSessionSelect) {
      chatSessionSelect.value = task.chatSession || "default";
    }
    setTargetChatSelection(task.targetChatId, task.targetChatTitle);
    setAgentHostWorkspaceModeSelection(task.agentHostWorkspaceMode);
    updateChatSessionDefaultNote();

    // Switch to edit tab (same form)
    switchTab("create", true);
    vscode.postMessage({ type: "requestPromptPreview", taskId: id });
    updatePromptFileNotice();
    resetTaskFormTracking();
  };

  if (newTaskBtn) {
    newTaskBtn.addEventListener("click", function () {
      openCreateTaskForm();
    });
  }

  if (openCreateBtn) {
    openCreateBtn.addEventListener("click", function () {
      openCreateTaskForm();
    });
  }

  if (editDeleteBtn) {
    editDeleteBtn.addEventListener("click", function () {
      if (!editingTaskId || !editingTaskCanDelete) {
        return;
      }
      window.deleteTask(editingTaskId);
    });
  }

  if (allowedTimeEnabledInput) {
    allowedTimeEnabledInput.addEventListener("change", function () {
      setAllowedTimeWindowEnabled(allowedTimeEnabledInput.checked, true);
    });
  }

  setAllowedTimeWindowEnabled(
    !!(
      (allowedTimeStartInput && allowedTimeStartInput.value) ||
      (allowedTimeEndInput && allowedTimeEndInput.value)
    ),
    false,
  );

  window.copyPrompt = function (id) {
    // Route through the action callback so that template-based prompts
    // are resolved from the file (consistent with tree view copy).
    vscode.postMessage({ type: "copyTask", taskId: id });
  };

  window.duplicateTask = function (id) {
    vscode.postMessage({ type: "duplicateTask", taskId: id });
  };

  window.moveTaskToCurrentWorkspace = function (id) {
    vscode.postMessage({ type: "moveTaskToCurrentWorkspace", taskId: id });
  };

  window.toggleTask = function (id) {
    vscode.postMessage({ type: "toggleTask", taskId: id });
  };

  window.deleteTask = function (id) {
    if (!id) {
      return;
    }

    // Send delete request to extension (confirmation/not-found handling lives there)
    vscode.postMessage({ type: "deleteTask", taskId: id });
  };

  // Handle messages from extension
  window.addEventListener("message", function (event) {
    var message = event.data;

    try {
      switch (message.type) {
        case "attachmentsPicked":
          if (
            (typeof message.formGeneration === "number" &&
              message.formGeneration !== taskFormGeneration) ||
            (message.scope && message.scope !== getCurrentScopeValue())
          ) {
            showFormError(strings.taskFormFileResultOutdated || "", 8000);
            break;
          }
          addAttachments(message.attachments);
          break;
        case "updateTasks":
          if (Array.isArray(message.workspacePaths)) {
            workspacePaths = message.workspacePaths.filter(Boolean);
          }
          renderTaskList(message.tasks);
          if (editingTaskId) {
            var editingTaskList = Array.isArray(tasks) ? tasks : [];
            var editingTask = editingTaskList.find(function (t) {
              return t && t.id === editingTaskId;
            });
            if (!editingTask) {
              setEditingMode(null);
            } else {
              var canDeleteInEdit =
                editingTask.scope === "global" ||
                isTaskInCurrentWorkspace(editingTask);
              setEditingMode(editingTaskId, { canDelete: canDeleteInEdit });
            }
          }
          break;
        case "updatePromptPreviews":
          if (Array.isArray(message.previews)) {
            message.previews.forEach(function (preview) {
              if (!preview || typeof preview.taskId !== "string") return;
              var task = getTaskById(preview.taskId);
              if (
                !task ||
                String(preview.promptPath || "") !==
                  String(task.promptPath || "").trim()
              ) {
                return;
              }
              var existing = promptFilePreviews[preview.taskId];
              if (
                existing &&
                Date.parse(existing.resolvedAt) > Date.parse(preview.resolvedAt)
              ) {
                return;
              }
              promptFilePreviews[preview.taskId] = preview;
            });
            renderTaskList(tasks);
            syncEditingPromptFromPreview();
            updatePromptFileNotice();
          }
          break;
        case "updateAgents":
          {
            var currentAgentValue =
              pendingAgentValue || (agentSelect ? agentSelect.value : "");
            agents = Array.isArray(message.agents) ? message.agents : [];
            updateAgentOptions();
            if (agentSelect && currentAgentValue) {
              agentSelect.value = currentAgentValue;
              if (agentSelect.value === currentAgentValue) {
                pendingAgentValue = "";
              } else {
                pendingAgentValue = currentAgentValue;
              }
            }
          }
          break;
        case "updateAgentHostChats":
          updateTargetChatOptions(message.chats, message.error);
          break;
        case "updateAgentHostModels":
          applyAgentHostModelCatalog(message.models, message.error);
          break;
        case "updateModels":
          {
            var currentModelSelection = getCurrentModelSelection() || {
              model: pendingModelValue,
              modelName: pendingModelName,
              modelVendor: pendingModelVendor,
              modelFamily: pendingModelFamily,
              modelVersion: pendingModelVersion,
              modelReasoningEffort: pendingModelReasoningEffort,
              modelConfiguration: modelConfigurationState,
            };
            chatFallbackModels = Array.isArray(message.chatFallbackModels)
              ? message.chatFallbackModels
              : [];
            modelPickerDefault = Array.isArray(message.modelPickerDefault)
              ? message.modelPickerDefault
              : [];
            experimentalModelQualityEnabled =
              !!message.experimentalModelQualityEnabled;
            modelConfigurationExecutionEnabled =
              !!message.modelConfigurationExecutionEnabled;
            modelConfigurationSetupAvailable =
              !!message.modelConfigurationSetupAvailable;
            modelConfigurationSetupNoteText =
              message.modelConfigurationSetupNote || "";
            experimentalModelQualityNote =
              typeof message.experimentalModelQualityNote === "string"
                ? message.experimentalModelQualityNote
                : "";
            updateModelExperimentalNote();
            if (
              currentModelSelection &&
              (currentModelSelection.model || currentModelSelection.modelName)
            ) {
              if (applyModelSelection(currentModelSelection)) {
                var appliedSelection = getCurrentModelSelection();
                var hiddenReasoningEffort =
                  currentModelSelection.modelReasoningEffort &&
                  appliedSelection &&
                  !appliedSelection.modelReasoningEffort
                    ? currentModelSelection.modelReasoningEffort
                    : "";
                clearPendingModelSelection();
                pendingModelReasoningEffort = hiddenReasoningEffort;
              } else {
                pendingModelValue = currentModelSelection.model || "";
                pendingModelName = currentModelSelection.modelName || "";
                pendingModelVendor = currentModelSelection.modelVendor || "";
                pendingModelFamily = currentModelSelection.modelFamily || "";
                pendingModelVersion = currentModelSelection.modelVersion || "";
                pendingModelReasoningEffort =
                  currentModelSelection.modelReasoningEffort || "";
              }
            } else {
              updateModelOptions(null);
            }
            updateModelSelectionStatus();
            updateChatFallbackModelOptions();
          }
          break;
        case "updatePromptTemplates":
          promptTemplates = Array.isArray(message.templates)
            ? message.templates
            : [];
          skillTemplates = Array.isArray(message.skills) ? message.skills : [];
          renderSkillOptions();
          {
            var sourceElement = document.querySelector(
              'input[name="prompt-source"]:checked',
            );
            var currentSource = sourceElement ? sourceElement.value : "inline";
            var currentTemplateValue =
              pendingTemplatePath ||
              (templateSelect ? templateSelect.value : "");
            updateTemplateOptions(currentSource, currentTemplateValue);
            if (templateSelect && currentTemplateValue) {
              if (templateSelect.value === currentTemplateValue) {
                pendingTemplatePath = "";
              } else {
                pendingTemplatePath = currentTemplateValue;
              }
            }
            updateTemplateGroupVisibility(currentSource);
          }
          break;
        case "updateDefaults":
          defaultScope =
            message.defaultScope === "global" ? "global" : "workspace";
          defaultAutoMode = !!message.defaultAutoMode;
          defaultChatSession =
            message.defaultChatSession === "continue" ? "continue" : "new";
          if (typeof message.defaultChatSessionNote === "string") {
            defaultChatSessionNote = message.defaultChatSessionNote;
          }
          {
            var rawJitter =
              typeof message.defaultJitterSeconds === "number"
                ? message.defaultJitterSeconds
                : Number(message.defaultJitterSeconds);
            if (isFinite(rawJitter)) {
              var boundedJitter = Math.floor(rawJitter);
              defaultJitterSeconds = Math.min(Math.max(boundedJitter, 0), 1800);
            }
          }
          applyUpdatedDefaultsToCreateForm();
          break;
        case "updateDisplaySettings":
          showCopilotCliControls = message.showCopilotCliControls === true;
          updateCliControlVisibility();
          break;
        case "promptTemplateLoaded":
          {
            if (
              (typeof message.formGeneration === "number" &&
                message.formGeneration !== taskFormGeneration) ||
              (typeof message.templateRequestId === "number" &&
                message.templateRequestId !== activeTemplateRequestId)
            ) {
              showFormError(strings.taskFormFileResultOutdated || "", 8000);
              break;
            }
            var loadedPath = message.path ? String(message.path) : "";
            if (loadedPath) {
              clearTemplateLoading(loadedPath);
            }
            if (
              typeof message.templateRequestId === "number" &&
              promptEditRevision !== templatePromptEditRevision
            ) {
              showFormError(strings.taskFormFileResultOutdated || "", 8000);
              break;
            }
            var promptSourceEl = document.querySelector(
              'input[name="prompt-source"]:checked',
            );
            var currentPromptSource = promptSourceEl
              ? promptSourceEl.value
              : "inline";
            if (
              currentPromptSource !== "local" &&
              currentPromptSource !== "global"
            ) {
              break;
            }
            if (
              templateSelect &&
              message.path &&
              templateSelect.value !== message.path
            ) {
              break;
            }
            var promptTextEl = document.getElementById("prompt-text");
            if (promptTextEl) {
              if (
                normalizePromptNewlines(promptTextEl.value) !==
                normalizePromptNewlines(message.content)
              ) {
                markTaskFormDirty();
              }
              promptTextEl.value = message.content;
              setTemplatePromptBaseline(String(message.content || ""));
            }
          }
          break;
        case "switchToList":
          clearPendingSubmitState();
          resetForm();
          switchTab("list");
          if (message.successMessage) {
            var toast = document.getElementById("success-toast");
            if (toast) {
              if (successToastFadeTimer !== null) {
                clearTimeout(successToastFadeTimer);
              }
              if (successToastHideTimer !== null) {
                clearTimeout(successToastHideTimer);
              }
              var prefix = strings.webviewSuccessPrefix || "\u2714 ";
              toast.textContent = prefix + message.successMessage;
              toast.style.display = "block";
              toast.style.opacity = "1";
              successToastFadeTimer = setTimeout(function () {
                toast.style.opacity = "0";
                successToastFadeTimer = null;
              }, 3000);
              successToastHideTimer = setTimeout(function () {
                toast.style.display = "none";
                toast.style.opacity = "1";
                successToastHideTimer = null;
              }, 3500);
            }
          }
          break;
        case "focusTask":
          switchTab("list");
          setTimeout(function () {
            var list = document.querySelectorAll(".task-card");
            var card = null;
            for (var i = 0; i < list.length; i++) {
              var el = list[i];
              if (
                el &&
                el.getAttribute &&
                el.getAttribute("data-id") === message.taskId
              ) {
                card = el;
                break;
              }
            }
            if (card) card.scrollIntoView({ behavior: "smooth" });
          }, 100);
          break;
        case "editTask":
          if (message.taskId && typeof window.editTask === "function") {
            if (message.protectUnsavedForm === true) {
              openTaskFromNotification(message.taskId);
            } else {
              window.editTask(message.taskId);
            }
          }
          break;
        case "confirmUnsavedFormChangesResult":
          finishTaskFormConfirmation(message);
          break;
        case "startCreateTask":
          openCreateTaskForm();
          break;
        case "showError":
          if (
            (typeof message.formGeneration === "number" &&
              message.formGeneration !== taskFormGeneration) ||
            (typeof message.templateRequestId === "number" &&
              message.templateRequestId !== activeTemplateRequestId)
          ) {
            showFormError(strings.taskFormFileResultOutdated || "", 8000);
            break;
          }
          var rawText =
            message.text == null
              ? String(strings.webviewUnknown || "")
              : String(message.text);
          var safeText = sanitizeAbsolutePaths(rawText.split(/\r?\n/)[0]);
          var displayText = safeText.trim()
            ? safeText
            : String(strings.webviewUnknown || "");
          showFormError(displayText, 8000);
          setTemplatePromptBaseline(null);
          clearTemplateLoading();
          clearPendingSubmitState();
          switchTab("create");
          break;
      }
    } catch (e) {
      var prefix = strings.webviewClientErrorPrefix || "";
      var rawError = e && e.message ? e.message : e;
      rawError = String(rawError).split(/\r?\n/)[0];
      var safeError = sanitizeAbsolutePaths(rawError);
      var displayError = safeError.trim()
        ? safeError
        : String(strings.webviewUnknown || "");
      showFormError(prefix + displayError);
      clearTemplateLoading();
      clearPendingSubmitState();
      switchTab("create");
    }
  });

  // Initial render
  renderTaskList(tasks);
  setModelFallbackSelection(null);
  refreshAgentHostModels();
  scheduleLayoutRefresh();

  // Notify extension that webview is ready
  vscode.postMessage({ type: "webviewReady" });
})();
