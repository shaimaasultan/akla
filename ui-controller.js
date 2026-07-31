const UIState = {
  IDLE: "idle",
  LOADING_DATA: "loading_data",
  SHOWING_RESULTS: "showing_results",
  ERROR: "error"
};

let state = UIState.IDLE;

function setState(newState) {
  state = newState;
  document.getElementById("status").textContent = newState.replace("_", " ");
}

function updateProgressUI(pct) {
  document.getElementById("progressBar").style.width = pct + "%";
}
