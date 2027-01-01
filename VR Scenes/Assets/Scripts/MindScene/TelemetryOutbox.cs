using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace MindScene
{
    /// <summary>
    /// Session events that still have to reach the server, kept on disk so that nothing is lost when the app closes,
    /// crashes or the battery runs out while the headset is offline.
    ///
    /// Each pairing has one box: a small text file with the server address, the session id, that pairing's token and
    /// one event (JSON) per line. A box is deleted once it is empty, and at the latest after five hours, when its
    /// token no longer works. When the headset pairs again with the same session, the new box takes over the events
    /// of the old one, because a new pairing code ends the old token.
    ///
    /// Plain C# without UnityEngine (and without newer language features), so it can be tested outside Unity.
    /// </summary>
    public sealed class TelemetryOutbox
    {
        public const int MaxEvents = 1000;
        static readonly TimeSpan MaxAge = TimeSpan.FromHours(5);
        const string Header = "mindwell-outbox-1";
        const string Extension = ".outbox";

        public sealed class Box
        {
            public string Url { get; internal set; }
            public string SessionId { get; internal set; }
            public string Token { get; internal set; }
            /// <summary>The server no longer accepts the token. The events wait for a new pairing with their session.</summary>
            public bool Refused { get; internal set; }
            public int Count { get { return Events.Count; } }

            internal string Path;
            internal DateTime CreatedUtc;
            internal readonly List<string> Events = new List<string>();
        }

        readonly string folder;
        readonly Action<string> warn;
        readonly List<Box> boxes = new List<Box>();

        /// <summary>The box of the present pairing. Null before the first pairing.</summary>
        public Box Current { get; private set; }

        public TelemetryOutbox(string folder, Action<string> warn)
        {
            this.folder = folder;
            this.warn = warn;
            Load();
        }

        /// <summary>Starts the box of a new pairing.</summary>
        public Box Open(string url, string sessionId, string token)
        {
            var box = new Box { Url = url, SessionId = sessionId, Token = token, CreatedUtc = DateTime.UtcNow, Path = System.IO.Path.Combine(folder, Guid.NewGuid().ToString("N") + Extension) };
            var earlier = boxes.FindAll(delegate(Box b) { return b.SessionId == sessionId && b.Url == url; });
            foreach (var old in earlier) box.Events.AddRange(old.Events);
            Trim(box);
            // the new file is complete before the old ones go
            bool saved = box.Events.Count == 0 || Save(box);
            foreach (var old in earlier)
            {
                boxes.Remove(old);
                if (saved) Delete(old);
            }
            if (Current != null && Current.Events.Count == 0) Remove(Current);
            boxes.Add(box);
            Current = box;
            return box;
        }

        /// <summary>Adds an event (one JSON object, without line breaks) to the present pairing.</summary>
        public void Add(string json)
        {
            var box = Current;
            if (box == null || string.IsNullOrEmpty(json)) return;
            box.Events.Add(json);
            if (box.Events.Count > MaxEvents) { Trim(box); Save(box); return; }
            if (box.Events.Count == 1) { Save(box); return; }
            try { File.AppendAllText(box.Path, json + "\n", new UTF8Encoding(false)); }
            catch (Exception e) { Warn("could not save an event", e); }
        }

        /// <summary>The next box with something to send: the present session first, so a stop request is never held up.</summary>
        public Box Next(bool currentReady)
        {
            if (currentReady && Current != null && Current.Count > 0 && !Current.Refused) return Current;
            foreach (var b in boxes)
                if (b != Current && b.Count > 0 && !b.Refused) return b;
            return null;
        }

        public List<string> Peek(Box box, int count)
        {
            return box.Events.GetRange(0, Math.Min(count, box.Events.Count));
        }

        /// <summary>
        /// The server has these events. They are found again by their content, because the queue may have been trimmed
        /// while they were on their way.
        /// </summary>
        public void Confirm(Box box, List<string> sent)
        {
            if (!boxes.Contains(box)) return; // a new pairing took its events over meanwhile
            var done = new HashSet<string>(sent);
            box.Events.RemoveAll(delegate(string e) { return done.Contains(e); });
            if (box.Events.Count > 0) { Save(box); return; }
            if (box == Current) Delete(box); else Remove(box);
        }

        public void Refuse(Box box) { box.Refused = true; }

        // ------------------------------------------------------------------ files

        void Load()
        {
            string[] files;
            try
            {
                Directory.CreateDirectory(folder);
                // left when the app was killed while saving: complete if the old file is already gone, otherwise not needed
                foreach (var temporary in Directory.GetFiles(folder, "*" + Extension + ".tmp"))
                {
                    string final = temporary.Substring(0, temporary.Length - 4);
                    if (File.Exists(final)) File.Delete(temporary); else File.Move(temporary, final);
                }
                files = Directory.GetFiles(folder, "*" + Extension);
            }
            catch (Exception e) { Warn("the folder can't be used", e); return; }
            foreach (var path in files)
            {
                try
                {
                    var lines = File.ReadAllLines(path, Encoding.UTF8);
                    long ticks;
                    if (lines.Length < 5 || lines[0] != Header || !long.TryParse(lines[1], out ticks)) { File.Delete(path); continue; }
                    var box = new Box { Path = path, CreatedUtc = new DateTime(ticks, DateTimeKind.Utc), Url = lines[2], SessionId = lines[3], Token = lines[4] };
                    var age = DateTime.UtcNow - box.CreatedUtc;
                    // the last line may be cut off when the app was killed while writing
                    for (int i = 5; i < lines.Length; i++) if (lines[i].StartsWith("{") && lines[i].EndsWith("}")) box.Events.Add(lines[i]);
                    if (age > MaxAge || age < -MaxAge || box.Events.Count == 0) { File.Delete(path); continue; }
                    boxes.Add(box);
                }
                catch (Exception e) { Warn("a file can't be read", e); }
            }
            boxes.Sort(delegate(Box a, Box b) { return a.CreatedUtc.CompareTo(b.CreatedUtc); });
        }

        bool Save(Box box)
        {
            string temporary = box.Path + ".tmp";
            try
            {
                var text = new StringBuilder();
                text.Append(Header).Append('\n').Append(box.CreatedUtc.Ticks).Append('\n').Append(box.Url).Append('\n').Append(box.SessionId).Append('\n').Append(box.Token).Append('\n');
                foreach (var e in box.Events) text.Append(e).Append('\n');
                // written next to the old file first, so a crash leaves one of the two complete
                File.WriteAllText(temporary, text.ToString(), new UTF8Encoding(false));
                if (File.Exists(box.Path)) File.Delete(box.Path);
                File.Move(temporary, box.Path);
                return true;
            }
            catch (Exception e) { Warn("could not save the events", e); return false; }
        }

        void Remove(Box box) { boxes.Remove(box); Delete(box); }

        void Delete(Box box)
        {
            try { if (File.Exists(box.Path)) File.Delete(box.Path); }
            catch (Exception e) { Warn("could not delete a file", e); }
        }

        /// <summary>When there are too many events, the oldest go first, but stop requests and distress ratings stay.</summary>
        static void Trim(Box box)
        {
            while (box.Events.Count > MaxEvents)
            {
                int i = box.Events.FindIndex(delegate(string e) { return e.IndexOf("\"patient.stop_requested\"", StringComparison.Ordinal) < 0 && e.IndexOf("\"suds.reported\"", StringComparison.Ordinal) < 0; });
                box.Events.RemoveAt(Math.Max(0, i));
            }
        }

        void Warn(string what, Exception e) { if (warn != null) warn("MindScene outbox: " + what + ": " + e.Message); }
    }
}
