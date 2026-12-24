// Gemini 3.8 Flash's reply to the sketch example, captured on 2026-12-24. One line is
// corrected (setPreset): choosing 5 min also lit up 15 and 25 min.
export const demoSketchReply = `This single-file HTML page faithfully recreates your hand-drawn focus timer with selectable durations, a progress ring that fills up over time, start/pause and reset controls, and a completed session counter.

\`\`\`html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Focus Timer</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #f7f4eb repeating-linear-gradient(0deg, transparent, transparent 31px, #d7e2ea 31px, #d7e2ea 32px);
      font-family: "Comic Sans MS", "Chalkboard SE", "Segoe Print", cursive, sans-serif;
      color: #1e2942;
    }
    .card {
      background: #fffcf4;
      width: 340px;
      padding: 28px 22px;
      border: 3px solid #1e2942;
      border-radius: 28px 24px 30px 22px / 22px 28px 22px 30px;
      box-shadow: 4px 6px 0 #1e294220;
      display: flex;
      flex-direction: column;
      align-items: center;
      position: relative;
    }
    h1 {
      font-size: 2rem;
      font-weight: 700;
      letter-spacing: 0.5px;
      margin-bottom: 8px;
    }
    .hint {
      position: absolute;
      right: 28px;
      top: 64px;
      color: #cf4932;
      font-size: 0.95rem;
      transform: rotate(4deg);
    }
    .dial-wrap {
      position: relative;
      width: 210px;
      height: 210px;
      margin: 10px 0 18px;
    }
    svg.dial {
      width: 100%;
      height: 100%;
      transform: rotate(-90deg);
    }
    .track {
      fill: none;
      stroke: #1e2942;
      stroke-width: 3;
    }
    .inner-ring {
      fill: none;
      stroke: #1e2942;
      stroke-width: 3;
    }
    .fill-ring {
      fill: none;
      stroke: #cf4932;
      stroke-width: 14;
      stroke-linecap: round;
      stroke-dasharray: 546;
      stroke-dashoffset: 546;
      transition: stroke-dashoffset 0.5s linear;
    }
    .time-display {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 2.3rem;
      font-weight: bold;
      letter-spacing: 1px;
    }
    .presets {
      display: flex;
      gap: 8px;
      width: 100%;
      justify-content: space-between;
      margin-bottom: 12px;
    }
    button {
      font-family: inherit;
      background: transparent;
      border: 2.5px solid #1e2942;
      border-radius: 18px 14px 16px 14px / 14px 18px 14px 16px;
      color: #1e2942;
      cursor: pointer;
      font-size: 1rem;
      font-weight: 600;
      padding: 6px 12px;
      transition: transform 0.08s ease, background 0.15s;
    }
    button:active { transform: scale(0.96); }
    .presets button.active {
      background: #1e2942;
      color: #fffcf4;
    }
    .actions {
      display: flex;
      gap: 12px;
      width: 100%;
      margin-bottom: 16px;
    }
    .actions button {
      flex: 1;
      padding: 10px 0;
      font-size: 1.15rem;
    }
    #startBtn {
      background: repeating-linear-gradient(
        -45deg,
        transparent,
        transparent 6px,
        #1e294215 6px,
        #1e294215 10px
      );
    }
    .footer {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 1.05rem;
    }
    .dots {
      display: flex;
      gap: 6px;
    }
    .dot {
      width: 12px;
      height: 12px;
      border: 2.5px solid #cf4932;
      border-radius: 50%;
    }
    .dot.filled {
      background: #cf4932;
    }
  </style>
</head>
<body>

  <div class="card">
    <h1>Focus timer</h1>
    <span class="hint">fills up!</span>

    <div class="dial-wrap">
      <svg class="dial" viewBox="0 0 200 200">
        <!-- Outer border -->
        <circle class="track" cx="100" cy="100" r="92" />
        <!-- Progress arc that fills up -->
        <circle class="fill-ring" id="fillRing" cx="100" cy="100" r="87" />
        <!-- Inner border -->
        <circle class="inner-ring" cx="100" cy="100" r="80" />
      </svg>
      <div class="time-display" id="timeDisplay">25:00</div>
    </div>

    <div class="presets">
      <button onclick="setPreset(5)">5 min</button>
      <button onclick="setPreset(15)">15 min</button>
      <button class="active" onclick="setPreset(25)">25 min</button>
    </div>

    <div class="actions">
      <button id="startBtn" onclick="toggleTimer()">start</button>
      <button id="resetBtn" onclick="resetTimer()">Reset</button>
    </div>

    <div class="footer">
      <span>done today</span>
      <div class="dots" id="dotsContainer">
        <span class="dot filled"></span>
        <span class="dot filled"></span>
        <span class="dot"></span>
        <span class="dot"></span>
      </div>
    </div>
  </div>

  <script>
    const CIRCUMFERENCE = 2 * Math.PI * 87; // ~546.6
    let totalSeconds = 25 * 60;
    let remainingSeconds = totalSeconds;
    let timerId = null;
    let sessionsCompleted = 2;

    const timeDisplay = document.getElementById('timeDisplay');
    const fillRing = document.getElementById('fillRing');
    const startBtn = document.getElementById('startBtn');
    const dotsContainer = document.getElementById('dotsContainer');

    function updateDisplay() {
      const m = Math.floor(remainingSeconds / 60).toString().padStart(2, '0');
      const s = (remainingSeconds % 60).toString().padStart(2, '0');
      timeDisplay.textContent = \`\${m}:\${s}\`;

      // Fills UP as time progresses:
      const elapsed = totalSeconds - remainingSeconds;
      const progress = totalSeconds > 0 ? elapsed / totalSeconds : 0;
      const offset = CIRCUMFERENCE * (1 - progress);
      fillRing.style.strokeDashoffset = offset;
    }

    function toggleTimer() {
      if (timerId) {
        clearInterval(timerId);
        timerId = null;
        startBtn.textContent = 'start';
      } else {
        if (remainingSeconds <= 0) remainingSeconds = totalSeconds;
        timerId = setInterval(() => {
          remainingSeconds--;
          updateDisplay();
          if (remainingSeconds <= 0) {
            clearInterval(timerId);
            timerId = null;
            startBtn.textContent = 'start';
            sessionsCompleted++;
            renderDots();
          }
        }, 1000);
        startBtn.textContent = 'pause';
      }
    }

    function resetTimer() {
      if (timerId) {
        clearInterval(timerId);
        timerId = null;
      }
      startBtn.textContent = 'start';
      remainingSeconds = totalSeconds;
      updateDisplay();
    }

    function setPreset(minutes) {
      document.querySelectorAll('.presets button').forEach(b => {
        b.classList.toggle('active', b.textContent === \`\${minutes} min\`);
      });
      totalSeconds = minutes * 60;
      resetTimer();
    }

    function renderDots() {
      dotsContainer.innerHTML = '';
      const totalDots = Math.max(4, sessionsCompleted);
      for (let i = 0; i < totalDots; i++) {
        const span = document.createElement('span');
        span.className = 'dot' + (i < sessionsCompleted ? ' filled' : '');
        dotsContainer.appendChild(span);
      }
    }

    updateDisplay();
  </script>
</body>
</html>
\`\`\``;
