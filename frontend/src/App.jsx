import { useState, useRef, useEffect } from "react";
import "./App.css";


const API = "/api";
const MAX_IMAGE_MB = 100;
const MAX_MB = 500; // audio and video


const FEATURES = [
  ["🖼️", "Image Checks", "Estimate AI generation and highlight areas worth checking."],
  ["🎙️", "Audio and Video Checks", "Flag parts of a recording that may be generated or edited."],
  ["📊", "Forensic Reports", "Download automated scores and findings for review."],
];
const EDITORS = /photoshop|lightroom|gimp|snapseed|picsart|canva|pixlr|affinity|photopea|facetune/i;


const scrollToId = (id) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
const png = (data) => `data:image/png;base64,${data}`;
const outOf100 = (s) => (s == null ? "Not available" : `${Math.round(s * 100)} / 100`);
const level = (s) =>
  s >= 0.85 ? "Very close to AI-generated"
  : s >= 0.65 ? "Close to AI-generated"
  : s >= 0.4 ? "Uncertain"
  : "Low signs of AI generation";


const explain = (ai, edit) => [
  ai == null ? "The AI detector did not run."
    : ai >= 0.65 ? "The AI model gave this image a high AI-generation score."
    : ai >= 0.4 ? "The AI model was unsure about this image."
    : "The AI model gave this image a low AI-generation score.",
  edit >= 0.65 ? "Large areas differ in compression or noise, which can be a sign of editing or just detailed texture."
    : edit >= 0.4 ? "Some areas differ in compression or noise, so they are worth checking."
    : "The compression and noise checks found no strong differences.",
].join(" ");


function Bar({ label, score }) {
  const pct = score == null ? 0 : Math.round(score * 100);
  const color = pct >= 65 ? "#ef4444" : pct >= 40 ? "#f59e0b" : "#22c55e";
  return (
    <div style={{ margin: "14px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <span>{label}</span><span>{outOf100(score)}</span>
      </div>
      <div style={{ background: "#8884", borderRadius: 6, height: 16 }}>
        <div style={{ width: `${pct}%`, height: "100%", background: color, borderRadius: 6 }} />
      </div>
    </div>
  );
}


// Original image with the heatmap on top at the chosen strength
function Layered({ result, strength }) {
  return (
    <div style={{ position: "relative" }}>
      <img src={png(result.original_b64)} alt="Original" style={{ display: "block", width: "100%" }} />
      <img src={png(result.heatmap_b64)} alt="Heatmap"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: strength / 100 }} />
    </div>
  );
}


function ResultPanel({ result }) {
  const [strength, setStrength] = useState(60);
  const [zoomed, setZoomed] = useState(null);
  const [scale, setScale] = useState(1);
  const open = (value) => { setScale(1); setZoomed(value); };
  const info = result.fileInfo;
  const software = result.exif?.Software;
  const { ai_score: ai, edit_score: edit } = result;
  const rows = [
    ["AI generated?", ai == null ? "Not checked" : level(ai)],
    ["Edited?", edit >= 0.65 ? "Possible signs of editing" : edit >= 0.4 ? "Uncertain" : "No strong signs found"],
    ["Object erased?", "Not checked (no removal detector yet)"],
  ];


  return (
    <div style={{ textAlign: "left", maxWidth: 600, margin: "20px auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <tbody>
          {rows.map(([question, answer]) => (
            <tr key={question} style={{ borderBottom: "1px solid #8884" }}>
              <th style={{ textAlign: "left", padding: 8 }}>{question}</th>
              <td style={{ padding: 8 }}>{answer}</td>
            </tr>
          ))}
        </tbody>
      </table>


      <h3>Why this result?</h3>
      <p>{explain(ai, edit)}</p>
      {software && EDITORS.test(software) && (
        <p style={{ border: "2px solid #f59e0b", borderRadius: 8, padding: 10 }}>
          ⚠️ Editing software named in the file: <b>{software}</b>. This alone does not prove the image is fake.
        </p>
      )}


      <h3>Result graph</h3>
      <Bar label="AI-generation score" score={ai} />
      <Bar label="Editing-signs score" score={edit} />


      <h3>Areas worth checking: {result.suspicious_area_pct}%</h3>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        {[["Original", result.original_b64, 0], ["Heatmap", result.overlay_b64, 100]].map(([title, data, value]) => (
          <figure key={title} style={{ flex: "1 1 240px", margin: 0 }}>
            <img src={png(data)} alt={title} style={{ width: "100%", cursor: "zoom-in" }} onClick={() => open(value)} />
            <figcaption style={{ textAlign: "center" }}>{title}</figcaption>
          </figure>
        ))}
      </div>


      <h3>Heatmap slider</h3>
      <input type="range" min="0" max="100" value={strength} aria-label="Heatmap strength"
        onChange={(e) => setStrength(Number(e.target.value))} style={{ width: "100%" }} />
      <p>Heatmap strength: {strength}%. Tap the image to zoom.</p>
      <div onClick={() => open(strength)} style={{ cursor: "zoom-in" }}>
        <Layered result={result} strength={strength} />
      </div>


      {zoomed !== null && (
        <div style={{ position: "fixed", inset: 0, zIndex: 100, background: "#000e", display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", gap: 8, justifyContent: "center", padding: 10 }}>
            {[1, 2, 4].map((n) => <button key={n} onClick={() => setScale(n)}>{n}x</button>)}
            <button onClick={() => setZoomed(null)}>Close</button>
          </div>
          <div style={{ flex: 1, overflow: "auto" }}>
            <div style={{ width: `${scale * 100}%` }}>
              <Layered result={result} strength={zoomed} />
            </div>
          </div>
        </div>
      )}


      {info && (
        <>
          <h3>File details</h3>
          <p>Size: {info.size}</p>
          <p>Dimensions: {info.dimensions}</p>
          <p>Type: {info.type}</p>
        </>
      )}


      <h3>Image details</h3>
      {[["Make", "Camera brand"], ["Model", "Camera model"], ["DateTime", "Date"], ["Software", "Software"]].map(([key, label]) => (
        <p key={key} style={{ margin: "4px 0" }}><b>{label}:</b> {result.exif?.[key] || "Not available"}</p>
      ))}
      <p style={{ fontSize: 14 }}>Missing details do not mean an image is fake, and details can be changed.</p>
      <p style={{ fontSize: 14, opacity: 0.8 }}>Scores are automated estimates, not proof or accuracy figures.</p>
      <a href={`${API}/report/${result.id}`}>Download PDF report</a>
    </div>
  );
}


function TestResults() {
  const [data, setData] = useState(null);
  useEffect(() => {
    fetch("/results.json").then((r) => r.json()).then(setData).catch(() => {});
  }, []);
  if (!data?.real || !data?.ai) return null;
  return (
    <section className="section">
      <h2>Our Test Results</h2>
      <div className="cards">
        {[["Real photos identified", data.real], ["AI images identified", data.ai]].map(([title, c]) => (
          <div key={title} className="card">
            <h3>{title}</h3>
            <p style={{ fontSize: 28 }}>{c.correct} of {c.total}</p>
          </div>
        ))}
      </div>
      <p>Small team test of the image AI score, run on {data.date}. It does not measure the heatmap, audio or video.</p>
    </section>
  );
}


const time = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const score = (s) => (s == null ? "Not checked" : `${Math.round(s * 100)} / 100`);


const EXT = {
  audio: /\.(mp3|mpeg|mpg|wav|m4a|ogg|flac|aac|opus|wma|weba|amr)$/i,
  video: /\.(mp4|mov|mkv|webm|avi)$/i,
};
const ACCEPT = {
  audio: "audio/*,.mp3,.mpeg,.mpg,.wav,.m4a,.ogg,.flac,.aac,.opus,.wma,.weba,.amr",
  video: "video/*,.mp4,.mov,.mkv,.webm,.avi",
};


// kind is "audio" or "video"
function MediaAnalyzer({ kind, active, onActivate }) {
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const player = useRef(null);
  const chooser = useRef(null);


  // Free the preview URL when the file changes
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);


  // Clear this box when another analyzer becomes active
  useEffect(() => {
    if (active !== kind && !loading) {
      setFile(null);
      setUrl("");
      setResult(null);
      setError("");
    }
  }, [active]);


  const isVideo = kind === "video";
  const name = isVideo ? "Video" : "Audio";


  const pick = (f) => {
    if (!f || loading) return;
    onActivate(kind);
    setResult(null);
    setError("");
    if (!EXT[kind].test(f.name) && !f.type.startsWith(`${kind}/`)) {
      return setError(`Please choose ${isVideo ? "a video" : "an audio"} file.`);
    }
    if (f.size > MAX_MB * 1048576) return setError(`Please choose a file under ${MAX_MB} MB.`);
    setFile(f);
    setUrl(URL.createObjectURL(f));
  };


  const analyse = async () => {
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${API}/analyze-media`, { method: "POST", body: form });
      if (!res.ok) throw new Error(`Server error ${res.status}`);
      setResult(await res.json());
    } catch (err) {
      setError(`Analysis failed: ${err.message}`);
    }
    setLoading(false);
  };


  const seek = (seconds) => {
    player.current.currentTime = seconds;
    player.current.play();
  };


  const Player = kind;


  return (
    <div>
      <h2>{name} Analyzer</h2>
      <div className="drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
        <div className="icon">{isVideo ? "🎬" : "🎙️"}</div>
        {file ? (
          <>
            <p className="hash">{file.name}</p>
            <Player key={url} ref={player} src={url} controls style={{ width: "100%", maxHeight: 360 }} />
          </>
        ) : (
          <p>Choose {isVideo ? "a video" : "an audio"} file (up to {MAX_MB} MB)</p>
        )}
        <input ref={chooser} type="file" accept={ACCEPT[kind]} hidden
          onChange={(e) => { pick(e.target.files[0]); e.target.value = ""; }} />
        <button onClick={() => chooser.current.click()} disabled={loading}>Choose File</button>
        <button onClick={analyse} disabled={!file || loading}>
          {loading ? "Analysing, this can take a while..." : `Analyze ${name}`}
        </button>
        {error && <p className="error">{error}</p>}
      </div>


      {result && (
        <div style={{ textAlign: "left", marginTop: 20 }}>
          <h3>{result.verdict}</h3>
          <p className="hash">SHA-256: {result.sha256}</p>
          {isVideo && <p>AI-generation score (picture): {score(result.video_score)}</p>}
          <p>AI-generation score (voice): {score(result.audio_score)}</p>
          <p>Editing-signs score: {score(result.edit_score)}</p>


          <h3>Parts worth checking</h3>
          {result.segments?.length ? (
            result.segments.map((s, i) => (
              <button key={i} onClick={() => seek(s.start)}
                style={{ display: "block", width: "100%", textAlign: "left", margin: "6px 0" }}>
                {time(s.start)} to {time(s.end)}: {s.reason}
              </button>
            ))
          ) : (
            <p>No specific parts were flagged.</p>
          )}
          <p style={{ fontSize: 14 }}>Scores are automated estimates, not proof.</p>
          {result.id && <a href={`${API}/report/${result.id}`}>Download PDF report</a>}
        </div>
      )}
    </div>
  );
}


export default function App() {
  const [items, setItems] = useState([]);
  const [history, setHistory] = useState([]);
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [active, setActive] = useState("image");
  const inputRef = useRef(null);
  const loading = progress !== "";


  // Clear the image box when audio or video becomes active
  useEffect(() => {
    if (active !== "image" && !loading) {
      setItems([]);
      setResult(null);
      setError("");
      window.location.hash = "";
    }
  }, [active]);


  // "#results" is the second page, so the phone's Back button works
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => { setHash(window.location.hash); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const onResults = hash === "#results" && result;


  const goTo = (id) => {
    window.location.hash = "";
    setTimeout(() => scrollToId(id), 50);
  };
  const show = (h) => { setResult(h); window.scrollTo(0, 0); };


  const pick = (list) => {
    if (loading) return;
    setActive("image");
    const images = Array.from(list).filter((f) => ["image/jpeg", "image/png"].includes(f.type));
    if (!images.length) return setError("Please choose JPG or PNG images.");
    if (images.some((f) => f.size > MAX_IMAGE_MB * 1048576)) {
      return setError(`Each image must be under ${MAX_IMAGE_MB} MB.`);
    }
    setError("");
    setResult(null);
    setItems(images.map((file) => ({ file, preview: URL.createObjectURL(file) })));
  };


  const analyse = async () => {
    setError("");
    setResult(null);
    const failed = [];
    for (let i = 0; i < items.length; i++) {
      const { file } = items[i];
      setProgress(`Analysing ${i + 1} of ${items.length}...`);
      try {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch(`${API}/analyze`, { method: "POST", body: form });
        if (!res.ok) throw new Error(`Server error ${res.status}`);
        const data = await res.json();
        const bitmap = await createImageBitmap(file).catch(() => null);
        data.fileInfo = {
          size: file.size < 1048576 ? `${(file.size / 1024).toFixed(1)} KB` : `${(file.size / 1048576).toFixed(2)} MB`,
          dimensions: bitmap ? `${bitmap.width} × ${bitmap.height} pixels` : "Not available",
          type: file.type,
        };
        setHistory((old) => [data, ...old]);
        setResult(data);
        window.location.hash = "results";
      } catch (err) {
        failed.push(`${file.name}: ${err.message}`);
      }
    }
    setProgress("");
    setError(failed.join(", "));
  };


  return (
    <div className="site">
      <nav className="nav">
        <div className="logo">🔍 CyberForensics</div>
        <div>
          <button onClick={() => goTo("home")}>Home</button>
          <button onClick={() => goTo("analyzer")}>Analyzer</button>
          <button onClick={() => goTo("about")}>About</button>
        </div>
      </nav>


      {/* Hidden rather than removed, so audio and video results are kept */}
      <div style={{ display: onResults ? "none" : "block" }}>
        <header id="home" className="hero">
          <p className="tag">AI-POWERED MEDIA SECURITY</p>
          <h1>Deepfake Media<br /><span>Forensics &amp; Detection</span></h1>
          <p className="lead">Check images, audio and video for signs of AI generation or editing.</p>
          <button onClick={() => scrollToId("analyzer")}>Start Analysis →</button>
        </header>


        <section id="analyzer" className="section analyzers">
          <div className="row">
            <div>
              <h2>Image Analyzer</h2>
              <div className="drop" onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files); }}>
                <div className="icon">📁</div>
                {items.length === 0 ? (
                  <p>Choose JPG, JPEG or PNG image (up to {MAX_IMAGE_MB} MB)</p>
                ) : (
                  <div>{items.map((item) => <img key={item.preview} src={item.preview} alt={item.file.name} />)}</div>
                )}
                <input ref={inputRef} type="file" accept="image/jpeg,image/png" multiple hidden
                  onChange={(e) => pick(e.target.files)} />
                <button onClick={() => inputRef.current.click()} disabled={loading}>Choose Image</button>
                <button onClick={analyse} disabled={!items.length || loading}>{loading ? progress : "Analyze Image"}</button>
                {loading && (
                  <div aria-label="Loading" style={{ width: 40, height: 40, borderRadius: "50%",
                    border: "5px solid #8884", borderTopColor: "#22c3ea", animation: "spin 1s linear infinite" }} />
                )}
                {error && <p className="error">{error}</p>}
                {result && !loading && <p><a href="#results">View results</a></p>}
              </div>
            </div>
            <MediaAnalyzer kind="audio" active={active} onActivate={setActive} />
            <MediaAnalyzer kind="video" active={active} onActivate={setActive} />
          </div>
        </section>
      </div>


      {onResults && (
        <div className="section">
          <button disabled={loading} onClick={() => { window.location.hash = ""; setItems([]); setError(""); }}>
            Analyse another file
          </button>
          {loading && <p>{progress}</p>}
          {error && <p className="error">{error}</p>}
          <div style={{ margin: "20px 0", padding: 20, borderRadius: 14, color: "white",
            background: result.verdict.startsWith("Likely AI") ? "#b91c1c"
              : result.verdict.startsWith("No strong") ? "#15803d" : "#b45309" }}>
            <h1 style={{ fontSize: 30 }}>{result.verdict}</h1>
            <p>{result.filename}</p>
            <p className="hash">SHA-256: {result.sha256}</p>
          </div>
          {history.length > 1 && (
            <>
              <h3>Comparison (tap an image to see its full result)</h3>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "center" }}>
                {history.map((h) => (
                  <div key={h.id} onClick={() => show(h)} style={{ width: 200, padding: 8, borderRadius: 10, cursor: "pointer",
                    border: h.id === result.id ? "3px solid #22d3ee" : "1px solid #8886" }}>
                    <img src={png(h.original_b64)} alt={h.filename} style={{ width: "100%", height: 220, objectFit: "contain" }} />
                    <p style={{ wordBreak: "break-all", fontSize: 13 }}>{h.filename}</p>
                    <p><b>{h.verdict}</b></p>
                    <p>AI score: {outOf100(h.ai_score)}</p>
                    <p>Editing score: {outOf100(h.edit_score)}</p>
                  </div>
                ))}
              </div>
            </>
          )}
          <ResultPanel key={result.id} result={result} />
        </div>
      )}


      <section id="about" className="section">
        <h2>Our Features</h2>
        <div className="cards">
          {FEATURES.map(([icon, title, text]) => (
            <div key={title} className="card">
              <div className="icon">{icon}</div>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>


      <TestResults />


      <section className="section" style={{ textAlign: "left", lineHeight: 1.7 }}>
        <h2>How to Upload</h2>


        <h3>Image</h3>
        <ol>
          <li>Click <b>Choose Image</b>, or drag an image into the box.</li>
          <li>Select one or more JPG or PNG files, each up to {MAX_IMAGE_MB} MB.</li>
          <li>Click <b>Analyze Image</b>. The results page opens when it is ready.</li>
        </ol>


        <h3>Audio</h3>
        <ol>
          <li>Click <b>Choose File</b> in the Audio box, or drag an audio file into it.</li>
          <li>Select a file up to {MAX_MB} MB.</li>
          <li>Click <b>Analyze Audio</b> and wait for the result below the box.</li>
        </ol>


        <h3>Video</h3>
        <ol>
          <li>Click <b>Choose File</b> in the Video box, or drag a video into it.</li>
          <li>Select a file up to {MAX_MB} MB.</li>
          <li>Click <b>Analyze Video</b> and wait for the result below the box.</li>
        </ol>
      </section>


      <footer>© 2026 Deepfake Media Forensics | Cyber Security Project</footer>
    </div>
  );
}