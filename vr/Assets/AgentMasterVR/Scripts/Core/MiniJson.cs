using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;

namespace AgentMasterVR.Core
{
    /// <summary>
    /// Zero-dependency, IL2CPP-safe JSON parser and serializer.
    /// Avoids reflection-based serializers that can fail under ARM64 managed code stripping.
    /// </summary>
    public static class MiniJson
    {
        public static object Deserialize(string json)
        {
            if (string.IsNullOrEmpty(json))
                return null;
            return Parser.Parse(json);
        }

        public static Dictionary<string, object> DeserializeObject(string json) =>
            Deserialize(json) as Dictionary<string, object>;

        public static string Serialize(object obj) => Serializer.Serialize(obj);

        sealed class Parser : IDisposable
        {
            const string WordBreak = "{}[],:\"";
            StringReader reader;

            Parser(string jsonString) => reader = new StringReader(jsonString);

            public static object Parse(string jsonString)
            {
                using var instance = new Parser(jsonString);
                return instance.ParseValue();
            }

            public void Dispose()
            {
                reader?.Dispose();
                reader = null;
            }

            enum Token
            {
                None,
                CurlyOpen,
                CurlyClose,
                SquaredOpen,
                SquaredClose,
                Colon,
                Comma,
                String,
                Number,
                True,
                False,
                Null
            }

            Dictionary<string, object> ParseObject()
            {
                var table = new Dictionary<string, object>(StringComparer.Ordinal);
                reader.Read(); // '{'

                while (true)
                {
                    switch (NextToken)
                    {
                        case Token.None:
                            return table;
                        case Token.Comma:
                            continue;
                        case Token.CurlyClose:
                            return table;
                        default:
                            var name = ParseString();
                            if (name == null)
                                return table;
                            if (NextToken != Token.Colon)
                                return table;
                            reader.Read(); // ':'
                            table[name] = ParseValue();
                            break;
                    }
                }
            }

            List<object> ParseArray()
            {
                var array = new List<object>();
                reader.Read(); // '['

                var parsing = true;
                while (parsing)
                {
                    var nextToken = NextToken;
                    switch (nextToken)
                    {
                        case Token.None:
                            return array;
                        case Token.Comma:
                            continue;
                        case Token.SquaredClose:
                            parsing = false;
                            break;
                        default:
                            var value = ParseByToken(nextToken);
                            array.Add(value);
                            break;
                    }
                }
                return array;
            }

            object ParseValue() => ParseByToken(NextToken);

            object ParseByToken(Token token)
            {
                switch (token)
                {
                    case Token.String: return ParseString();
                    case Token.Number: return ParseNumber();
                    case Token.CurlyOpen: return ParseObject();
                    case Token.SquaredOpen: return ParseArray();
                    case Token.True: return true;
                    case Token.False: return false;
                    case Token.Null: return null;
                    default: return null;
                }
            }

            string ParseString()
            {
                var s = new StringBuilder();
                if (reader.Peek() == '"')
                    reader.Read();

                var parsing = true;
                while (parsing)
                {
                    if (reader.Peek() == -1)
                        break;

                    var c = NextChar;
                    switch (c)
                    {
                        case '"':
                            parsing = false;
                            break;
                        case '\\':
                            if (reader.Peek() == -1)
                            {
                                parsing = false;
                                break;
                            }
                            c = NextChar;
                            switch (c)
                            {
                                case '"':
                                case '\\':
                                case '/':
                                    s.Append(c);
                                    break;
                                case 'b':
                                    s.Append('\b');
                                    break;
                                case 'f':
                                    s.Append('\f');
                                    break;
                                case 'n':
                                    s.Append('\n');
                                    break;
                                case 'r':
                                    s.Append('\r');
                                    break;
                                case 't':
                                    s.Append('\t');
                                    break;
                                case 'u':
                                    var hex = new char[4];
                                    for (var i = 0; i < 4; i++)
                                    {
                                        var next = reader.Read();
                                        if (next == -1)
                                        {
                                            hex = null;
                                            break;
                                        }
                                        hex[i] = (char)next;
                                    }
                                    if (hex != null && int.TryParse(new string(hex), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var code))
                                        s.Append((char)code);
                                    break;
                            }
                            break;
                        default:
                            s.Append(c);
                            break;
                    }
                }
                return s.ToString();
            }

            object ParseNumber()
            {
                var number = NextWord;
                if (number.IndexOf('.') == -1 && number.IndexOf('e') == -1 && number.IndexOf('E') == -1)
                {
                    if (long.TryParse(number, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedLong))
                        return parsedLong;
                }
                if (double.TryParse(number, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsedDouble))
                    return parsedDouble;
                return 0d;
            }

            void EatWhitespace()
            {
                while (reader.Peek() != -1 && char.IsWhiteSpace(PeekChar))
                    reader.Read();
            }

            char PeekChar => (char)reader.Peek();

            char NextChar => (char)reader.Read();

            string NextWord
            {
                get
                {
                    var word = new StringBuilder();
                    while (reader.Peek() != -1 && !IsWordBreak(PeekChar))
                        word.Append(NextChar);
                    return word.ToString();
                }
            }

            Token NextToken
            {
                get
                {
                    EatWhitespace();
                    if (reader.Peek() == -1)
                        return Token.None;

                    switch (PeekChar)
                    {
                        case '{': return Token.CurlyOpen;
                        case '}':
                            reader.Read();
                            return Token.CurlyClose;
                        case '[': return Token.SquaredOpen;
                        case ']':
                            reader.Read();
                            return Token.SquaredClose;
                        case ',':
                            reader.Read();
                            return Token.Comma;
                        case '"': return Token.String;
                        case ':': return Token.Colon;
                        case '0':
                        case '1':
                        case '2':
                        case '3':
                        case '4':
                        case '5':
                        case '6':
                        case '7':
                        case '8':
                        case '9':
                        case '-':
                            return Token.Number;
                    }

                    switch (NextWord)
                    {
                        case "false": return Token.False;
                        case "true": return Token.True;
                        case "null": return Token.Null;
                    }

                    return Token.None;
                }
            }

            static bool IsWordBreak(char c) => char.IsWhiteSpace(c) || WordBreak.IndexOf(c) != -1;
        }

        sealed class Serializer
        {
            readonly StringBuilder builder = new();

            Serializer() { }

            public static string Serialize(object obj)
            {
                var instance = new Serializer();
                instance.SerializeValue(obj);
                return instance.builder.ToString();
            }

            void SerializeValue(object value)
            {
                switch (value)
                {
                    case null:
                        builder.Append("null");
                        break;
                    case string str:
                        SerializeString(str);
                        break;
                    case bool b:
                        builder.Append(b ? "true" : "false");
                        break;
                    case IDictionary dict:
                        SerializeObject(dict);
                        break;
                    case IList list:
                        SerializeArray(list);
                        break;
                    case char ch:
                        SerializeString(ch.ToString());
                        break;
                    default:
                        SerializeOther(value);
                        break;
                }
            }

            void SerializeObject(IDictionary obj)
            {
                var first = true;
                builder.Append('{');
                foreach (DictionaryEntry entry in obj)
                {
                    if (!first)
                        builder.Append(',');
                    SerializeString(entry.Key.ToString());
                    builder.Append(':');
                    SerializeValue(entry.Value);
                    first = false;
                }
                builder.Append('}');
            }

            void SerializeArray(IList array)
            {
                builder.Append('[');
                var first = true;
                foreach (var obj in array)
                {
                    if (!first)
                        builder.Append(',');
                    SerializeValue(obj);
                    first = false;
                }
                builder.Append(']');
            }

            void SerializeString(string str)
            {
                builder.Append('"');
                foreach (var c in str)
                {
                    switch (c)
                    {
                        case '"': builder.Append("\\\""); break;
                        case '\\': builder.Append("\\\\"); break;
                        case '\b': builder.Append("\\b"); break;
                        case '\f': builder.Append("\\f"); break;
                        case '\n': builder.Append("\\n"); break;
                        case '\r': builder.Append("\\r"); break;
                        case '\t': builder.Append("\\t"); break;
                        default:
                            var codepoint = (int)c;
                            if (codepoint >= 32 && codepoint <= 126)
                            {
                                builder.Append(c);
                            }
                            else
                            {
                                builder.Append("\\u");
                                builder.Append(codepoint.ToString("x4", CultureInfo.InvariantCulture));
                            }
                            break;
                    }
                }
                builder.Append('"');
            }

            void SerializeOther(object value)
            {
                switch (value)
                {
                    case float f:
                        builder.Append(float.IsNaN(f) || float.IsInfinity(f) ? "0" : f.ToString("R", CultureInfo.InvariantCulture));
                        break;
                    case double d:
                        builder.Append(double.IsNaN(d) || double.IsInfinity(d) ? "0" : d.ToString("R", CultureInfo.InvariantCulture));
                        break;
                    case int or uint or long or ulong or short or ushort or byte or sbyte:
                        builder.Append(Convert.ToString(value, CultureInfo.InvariantCulture));
                        break;
                    case decimal dec:
                        builder.Append(dec.ToString(CultureInfo.InvariantCulture));
                        break;
                    default:
                        SerializeString(value.ToString());
                        break;
                }
            }
        }
    }

    /// <summary>Typed dictionary readers for MiniJson trees.</summary>
    public static class JsonExtensions
    {
        public static string GetString(this Dictionary<string, object> dict, string key, string fallback = "")
        {
            if (dict == null || !dict.TryGetValue(key, out var raw) || raw == null)
                return fallback;
            return raw is string s ? s : Convert.ToString(raw, CultureInfo.InvariantCulture) ?? fallback;
        }

        public static string GetOptionalString(this Dictionary<string, object> dict, string key)
        {
            if (dict == null || !dict.TryGetValue(key, out var raw) || raw == null)
                return null;
            var s = raw is string str ? str : Convert.ToString(raw, CultureInfo.InvariantCulture);
            return string.IsNullOrEmpty(s) ? null : s;
        }

        public static bool GetBool(this Dictionary<string, object> dict, string key, bool fallback = false)
        {
            if (dict == null || !dict.TryGetValue(key, out var raw) || raw == null)
                return fallback;
            if (raw is bool b)
                return b;
            if (raw is string s && bool.TryParse(s, out var parsed))
                return parsed;
            return fallback;
        }

        public static int GetInt(this Dictionary<string, object> dict, string key, int fallback = 0) =>
            (int)GetLong(dict, key, fallback);

        public static long GetLong(this Dictionary<string, object> dict, string key, long fallback = 0)
        {
            if (dict == null || !dict.TryGetValue(key, out var raw) || raw == null)
                return fallback;
            return raw switch
            {
                long l => l,
                int i => i,
                double d => (long)d,
                float f => (long)f,
                string s when long.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out var p) => p,
                _ => fallback
            };
        }

        public static double GetDouble(this Dictionary<string, object> dict, string key, double fallback = 0)
        {
            if (dict == null || !dict.TryGetValue(key, out var raw) || raw == null)
                return fallback;
            return raw switch
            {
                double d => d,
                float f => f,
                long l => l,
                int i => i,
                string s when double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var p) => p,
                _ => fallback
            };
        }

        public static float GetFloat(this Dictionary<string, object> dict, string key, float fallback = 0f) =>
            (float)GetDouble(dict, key, fallback);

        public static Dictionary<string, object> GetDict(this Dictionary<string, object> dict, string key)
        {
            if (dict == null || !dict.TryGetValue(key, out var raw))
                return null;
            return raw as Dictionary<string, object>;
        }

        public static List<object> GetList(this Dictionary<string, object> dict, string key)
        {
            if (dict == null || !dict.TryGetValue(key, out var raw))
                return null;
            return raw as List<object>;
        }
    }
}
