const params = new URLSearchParams(location.search);
const choice = document.getElementById(`ed-${params.get("editor")}`);
if (choice) choice.checked = true;

document.querySelectorAll('input[name="editor"]').forEach((input) => {
  input.addEventListener("change", () => {
    const url = new URL(location.href);
    url.searchParams.set("editor", input.value);
    history.replaceState(null, "", url);
  });
});

if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
  document.querySelectorAll("video[autoplay]").forEach((video) => {
    video.removeAttribute("autoplay");
    video.pause();
    video.controls = true;
  });
}

const COLORS = ["red", "gold", "blue", "white"];
document.querySelectorAll(".garland").forEach((garland) => {
  for (let i = 0; i < 32; i++) {
    const bulb = document.createElement("span");
    bulb.className = "bulb";
    bulb.dataset.color = COLORS[i % COLORS.length];
    bulb.style.setProperty("--i", String(i));
    bulb.style.setProperty("--k", String(i % 4));
    garland.append(bulb);
  }
});
