using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using System.Text;

namespace JunMD
{
// Fast, zero-reflection-loop RFC 8259 JSON codec compatible with Disk/Program contracts:
// - Objects deserialize to Dictionary<string, object>
// - Arrays deserialize to object[]
// - Integers fitting Int32 deserialize to int, larger integers to long, fractional/exp to double
// - Invalid JSON throws ArgumentException
static class FastJson
{
    static readonly Dictionary<Type, PropAccessor[]> PropCache = new Dictionary<Type, PropAccessor[]>();
    static readonly object PropLock = new object();

    sealed class PropAccessor
    {
        public string EncodedName;
        public MethodInfo Getter;
    }

    public static object Deserialize(string json)
    {
        if (json == null) throw new ArgumentException("JSON 不能为空");
        var p = new Parser(json);
        object val = p.ParseValue();
        p.SkipWs();
        if (!p.AtEnd) throw new ArgumentException("JSON 存在多余内容");
        return val;
    }

    public static T Deserialize<T>(string json)
    {
        object val = Deserialize(json);
        if (val == null) return default(T);
        if (val is T) return (T)val;
        if (typeof(T) == typeof(string[]) && val is object[])
        {
            var arr = (object[])val;
            var res = new string[arr.Length];
            for (int i = 0; i < arr.Length; i++) res[i] = arr[i] == null ? null : Convert.ToString(arr[i], CultureInfo.InvariantCulture);
            return (T)(object)res;
        }
        throw new ArgumentException("JSON 类型不匹配");
    }

    public static string Serialize(object value)
    {
        var sb = new StringBuilder(512);
        WriteValue(sb, value);
        return sb.ToString();
    }

    static PropAccessor[] GetAccessors(Type type)
    {
        lock (PropLock)
        {
            PropAccessor[] cached;
            if (PropCache.TryGetValue(type, out cached)) return cached;
            var props = type.GetProperties(BindingFlags.Public | BindingFlags.Instance);
            var list = new List<PropAccessor>(props.Length);
            for (int i = 0; i < props.Length; i++)
            {
                var prop = props[i];
                if (!prop.CanRead || prop.GetIndexParameters().Length != 0) continue;
                var nameSb = new StringBuilder(prop.Name.Length + 4);
                WriteString(nameSb, prop.Name);
                nameSb.Append(':');
                list.Add(new PropAccessor { EncodedName = nameSb.ToString(), Getter = prop.GetGetMethod(false) });
            }
            cached = list.ToArray();
            PropCache[type] = cached;
            return cached;
        }
    }

    static void WriteValue(StringBuilder sb, object value)
    {
        if (value == null)
        {
            sb.Append("null");
            return;
        }
        var s = value as string;
        if (s != null)
        {
            WriteString(sb, s);
            return;
        }
        if (value is bool)
        {
            sb.Append((bool)value ? "true" : "false");
            return;
        }
        if (value is int)
        {
            sb.Append(((int)value).ToString(CultureInfo.InvariantCulture));
            return;
        }
        if (value is long)
        {
            sb.Append(((long)value).ToString(CultureInfo.InvariantCulture));
            return;
        }
        if (value is double)
        {
            double d = (double)value;
            if (double.IsNaN(d) || double.IsInfinity(d)) sb.Append("null");
            else sb.Append(d.ToString("R", CultureInfo.InvariantCulture));
            return;
        }
        if (value is float)
        {
            float f = (float)value;
            if (float.IsNaN(f) || float.IsInfinity(f)) sb.Append("null");
            else sb.Append(f.ToString("R", CultureInfo.InvariantCulture));
            return;
        }
        if (value is decimal)
        {
            sb.Append(((decimal)value).ToString(CultureInfo.InvariantCulture));
            return;
        }
        if (value is char)
        {
            WriteString(sb, value.ToString());
            return;
        }
        if (value is uint || value is short || value is ushort || value is byte || value is sbyte || value is ulong)
        {
            sb.Append(Convert.ToString(value, CultureInfo.InvariantCulture));
            return;
        }
        var dict = value as IDictionary;
        if (dict != null)
        {
            sb.Append('{');
            bool first = true;
            foreach (DictionaryEntry entry in dict)
            {
                if (!first) sb.Append(',');
                first = false;
                WriteString(sb, Convert.ToString(entry.Key, CultureInfo.InvariantCulture));
                sb.Append(':');
                WriteValue(sb, entry.Value);
            }
            sb.Append('}');
            return;
        }
        var seq = value as IEnumerable;
        if (seq != null)
        {
            sb.Append('[');
            bool first = true;
            foreach (var item in seq)
            {
                if (!first) sb.Append(',');
                first = false;
                WriteValue(sb, item);
            }
            sb.Append(']');
            return;
        }
        if (value is DateTime)
        {
            sb.Append("\"\\/Date(");
            sb.Append(new DateTimeOffset(((DateTime)value).ToUniversalTime()).ToUnixTimeMilliseconds());
            sb.Append(")\\/\"");
            return;
        }
        var acc = GetAccessors(value.GetType());
        sb.Append('{');
        bool firstProp = true;
        for (int i = 0; i < acc.Length; i++)
        {
            if (acc[i].Getter == null) continue;
            if (!firstProp) sb.Append(',');
            firstProp = false;
            sb.Append(acc[i].EncodedName);
            WriteValue(sb, acc[i].Getter.Invoke(value, null));
        }
        sb.Append('}');
    }

    static void WriteString(StringBuilder sb, string s)
    {
        sb.Append('"');
        int start = 0;
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (c == '"' || c == '\\' || c < 0x20 || c == '\u2028' || c == '\u2029')
            {
                if (i > start) sb.Append(s, start, i - start);
                switch (c)
                {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    sb.Append("\\u");
                    sb.Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    break;
                }
                start = i + 1;
            }
        }
        if (start < s.Length) sb.Append(s, start, s.Length - start);
        sb.Append('"');
    }

    struct Parser
    {
        readonly string s;
        int i;
        int depth;
        const int MaxDepth = 512;

        public Parser(string json)
        {
            s = json;
            i = 0;
            depth = 0;
        }

        public bool AtEnd { get { return i >= s.Length; } }

        public void SkipWs()
        {
            while (i < s.Length)
            {
                char c = s[i];
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n') i++;
                else break;
            }
        }

        public object ParseValue()
        {
            SkipWs();
            if (i >= s.Length) throw new ArgumentException("JSON 意外结束");
            char c = s[i];
            if (c == '"') return ParseString();
            if (c == '{') return ParseObject();
            if (c == '[') return ParseArray();
            if (c == 't') return Expect("true", true);
            if (c == 'f') return Expect("false", false);
            if (c == 'n') return Expect("null", null);
            if (c == '-' || (c >= '0' && c <= '9')) return ParseNumber();
            throw new ArgumentException("JSON 非法字符：" + c);
        }

        object Expect(string literal, object value)
        {
            if (i + literal.Length > s.Length) throw new ArgumentException("JSON 字面量不完整");
            for (int k = 0; k < literal.Length; k++)
                if (s[i + k] != literal[k]) throw new ArgumentException("JSON 字面量无效");
            i += literal.Length;
            return value;
        }

        Dictionary<string, object> ParseObject()
        {
            if (++depth > MaxDepth) throw new ArgumentException("JSON 嵌套过深");
            i++; // '{'
            var map = new Dictionary<string, object>(StringComparer.Ordinal);
            SkipWs();
            if (i < s.Length && s[i] == '}')
            {
                i++;
                depth--;
                return map;
            }
            while (true)
            {
                SkipWs();
                if (i >= s.Length || s[i] != '"') throw new ArgumentException("JSON 对象键必须是字符串");
                string key = ParseString();
                SkipWs();
                if (i >= s.Length || s[i] != ':') throw new ArgumentException("JSON 缺少冒号");
                i++;
                map[key] = ParseValue();
                SkipWs();
                if (i >= s.Length) throw new ArgumentException("JSON 对象未闭合");
                char c = s[i++];
                if (c == '}')
                {
                    depth--;
                    return map;
                }
                if (c != ',') throw new ArgumentException("JSON 对象缺少逗号");
            }
        }

        object[] ParseArray()
        {
            if (++depth > MaxDepth) throw new ArgumentException("JSON 嵌套过深");
            i++; // '['
            var list = new List<object>();
            SkipWs();
            if (i < s.Length && s[i] == ']')
            {
                i++;
                depth--;
                return list.ToArray();
            }
            while (true)
            {
                list.Add(ParseValue());
                SkipWs();
                if (i >= s.Length) throw new ArgumentException("JSON 数组未闭合");
                char c = s[i++];
                if (c == ']')
                {
                    depth--;
                    return list.ToArray();
                }
                if (c != ',') throw new ArgumentException("JSON 数组缺少逗号");
            }
        }

        string ParseString()
        {
            i++; // '"'
            int start = i;
            StringBuilder sb = null;
            while (i < s.Length)
            {
                char c = s[i];
                if (c == '"')
                {
                    string result = sb == null ? s.Substring(start, i - start) : sb.Append(s, start, i - start).ToString();
                    i++;
                    return result;
                }
                if (c == '\\')
                {
                    if (sb == null) sb = new StringBuilder();
                    if (i > start) sb.Append(s, start, i - start);
                    i++;
                    if (i >= s.Length) throw new ArgumentException("JSON 转义不完整");
                    char esc = s[i++];
                    switch (esc)
                    {
                    case '"': sb.Append('"'); break;
                    case '\\': sb.Append('\\'); break;
                    case '/': sb.Append('/'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    case 'u':
                        if (i + 4 > s.Length) throw new ArgumentException("JSON Unicode 转义不完整");
                        int code = (Hex(s[i]) << 12) | (Hex(s[i + 1]) << 8) | (Hex(s[i + 2]) << 4) | Hex(s[i + 3]);
                        sb.Append((char)code);
                        i += 4;
                        break;
                    default: throw new ArgumentException("JSON 无效转义");
                    }
                    start = i;
                    continue;
                }
                if (c < 0x20) throw new ArgumentException("JSON 字符串含未转义控制字符");
                i++;
            }
            throw new ArgumentException("JSON 字符串未闭合");
        }

        static int Hex(char c)
        {
            if (c >= '0' && c <= '9') return c - '0';
            if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
            if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
            throw new ArgumentException("JSON Unicode 转义字符无效");
        }

        object ParseNumber()
        {
            int start = i;
            if (s[i] == '-') i++;
            if (i >= s.Length) throw new ArgumentException("JSON 数字不完整");
            if (s[i] == '0') i++;
            else if (s[i] >= '1' && s[i] <= '9')
            {
                while (i < s.Length && s[i] >= '0' && s[i] <= '9') i++;
            }
            else throw new ArgumentException("JSON 数字格式错误");
            bool isFloat = false;
            if (i < s.Length && s[i] == '.')
            {
                isFloat = true;
                i++;
                if (i >= s.Length || s[i] < '0' || s[i] > '9') throw new ArgumentException("JSON 小数部分无效");
                while (i < s.Length && s[i] >= '0' && s[i] <= '9') i++;
            }
            if (i < s.Length && (s[i] == 'e' || s[i] == 'E'))
            {
                isFloat = true;
                i++;
                if (i < s.Length && (s[i] == '+' || s[i] == '-')) i++;
                if (i >= s.Length || s[i] < '0' || s[i] > '9') throw new ArgumentException("JSON 指数无效");
                while (i < s.Length && s[i] >= '0' && s[i] <= '9') i++;
            }
            string num = s.Substring(start, i - start);
            if (!isFloat)
            {
                int iv;
                if (int.TryParse(num, NumberStyles.Integer, CultureInfo.InvariantCulture, out iv)) return iv;
                long lv;
                if (long.TryParse(num, NumberStyles.Integer, CultureInfo.InvariantCulture, out lv)) return lv;
            }
            double dv;
            if (double.TryParse(num, NumberStyles.Float, CultureInfo.InvariantCulture, out dv)) return dv;
            throw new ArgumentException("JSON 数字超出范围");
        }
    }
}
}
