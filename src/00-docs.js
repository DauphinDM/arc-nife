const NifeDocs = (() => {
  const KEYWORDS = [
    "namespace", "using", "public", "private", "export", "static", "extern", "unsafe",
    "struct", "enum", "interface", "impl", "in", "ref", "mut", "this", "as", "match",
    "if", "else", "while", "break", "continue", "return", "true", "false",
  ];
  const CONTROL_KEYWORDS = ["if", "else", "while", "break", "continue", "return"];
  const MODIFIER_KEYWORDS = ["public", "private", "export", "static", "extern", "unsafe"];
  const TYPE_NAMES = ["i32", "i64", "u32", "u64", "isize", "usize", "f32", "f64", "bool", "void", "str", "buffer", "string"];
  const STD_NAMESPACES = ["Args", "Buffer", "Console", "F32", "F64", "File", "Str"];
  const UNSUPPORTED = ["struct", "enum", "interface", "impl", "match", "this"];

  const KEYWORD_DOCS = {
    namespace: "Declare the file's namespace. Only one namespace declaration is allowed per file.",
    using: "Load another namespace or library, for example `using std;` or `using Base64;`.",
    public: "Expose a function to other namespaces. `Main` must be public.",
    private: "Keep a function visible only inside its own namespace (the default).",
    export: "Export a function from a shared library built with `--shared`. Exports use scalar value parameters only.",
    static: "Accepted modifier on top-level functions.",
    extern: "Declare a native function: `extern(\"lib.so\", \"dll.dll\") i32 Name(...);`. Calls require `unsafe`.",
    unsafe: "Mark a function or block as allowed to call native `extern` or `unsafe` functions.",
    in: "Pass a buffer as read-only borrow. The call site must also write `in`.",
    ref: "Pass a variable or buffer as a mutable borrow. The call site must also write `ref`.",
    mut: "Declare a mutable local: `mut i32 count = 0;`.",
    as: "Explicit numeric cast, for example `value as i64` or `angle as f32`. There are no implicit numeric conversions.",
    if: "Conditional statement. Condition must be `bool`.",
    else: "Alternative branch for `if`.",
    while: "Loop while the `bool` condition is true.",
    break: "Leave the innermost `while` loop.",
    continue: "Skip to the next iteration of the innermost `while` loop.",
    return: "Return from the current function with a value, or without one for `void`.",
    true: "Boolean true literal.",
    false: "Boolean false literal.",
    i32: "32-bit signed integer.",
    i64: "64-bit signed integer (`isize` is an alias).",
    u32: "32-bit unsigned integer.",
    u64: "64-bit unsigned integer (`usize` is an alias).",
    f32: "32-bit IEEE-754 floating point.",
    f64: "64-bit IEEE-754 floating point.",
    bool: "Boolean value: `true` or `false`.",
    void: "No value; valid for function returns only.",
    str: "Immutable NUL-terminated UTF-8 string. Lengths and indices are byte-based.",
    buffer: "Owned mutable byte buffer. Borrow with `in` to read or `ref` to modify.",
    isize: "Alias for `i64`.",
    usize: "Alias for `u64`.",
  };

  const P = (type, name, mode = "value") => ({ type, name, mode });
  const B = (params, returns, doc) => ({ params, returns, doc });

  const BUILTINS = {
    "Buffer.New": B([P("i32", "size")], "buffer", "Allocate a zero-filled owned buffer of `size` bytes. Negative sizes or allocation failure end the program with status 101."),
    "Buffer.Length": B([P("buffer", "data", "in")], "i32", "Byte length of a buffer. Writes `Buffer.Length(in data)`."),
    "Buffer.Pointer": B([P("buffer", "data", "in")], "u64", "Raw data address for native structs or pointers. Keep the buffer alive while native code uses it."),
    "Buffer.ReadByte": B([P("buffer", "data", "in"), P("i32", "index")], "i32", "Read one byte (0–255) at `index`. Bounds failure exits with status 101. Shorthand: `data[index]`."),
    "Buffer.WriteByte": B([P("buffer", "data", "ref"), P("i32", "index"), P("i32", "value")], "void", "Write the low 8 bits of `value` at `index`. Bounds failure exits with status 101. Shorthand: `data[index] = value`."),
    "Buffer.Read32": B([P("buffer", "data", "in"), P("i32", "index")], "i32", "Read a little-endian signed 32-bit integer at byte offset `index`."),
    "Buffer.Write32": B([P("buffer", "data", "ref"), P("i32", "index"), P("i32", "value")], "void", "Write a little-endian 32-bit integer at byte offset `index`. Bounds failure exits with status 101."),
    "Buffer.Find": B([P("buffer", "data", "in"), P("str", "part"), P("i32", "offset")], "i32", "First byte index of `part` in the buffer at or after `offset`, or `-1`."),
    "Buffer.AsciiEnd": B([P("buffer", "data", "in"), P("i32", "offset")], "i32", "First index at or after `offset` whose byte is at least 128, or buffer length if the rest is ASCII; `-1` for an invalid offset."),
    "Buffer.IsHex": B([P("buffer", "data", "in"), P("i32", "length")], "bool", "True when the first `length` bytes are ASCII hexadecimal digits."),
    "Buffer.IsBase64": B([P("buffer", "data", "in"), P("i32", "length")], "bool", "True when the first `length` bytes use the standard Base64 alphabet without padding."),
    "Buffer.Compare": B([P("buffer", "a", "in"), P("buffer", "b", "in")], "i32", "Lexicographic byte comparison returning `-1`, `0`, or `1`."),
    "Buffer.Copy": B([P("buffer", "source", "in"), P("i32", "start"), P("buffer", "dest", "ref"), P("i32", "offset"), P("i32", "count")], "bool", "Copy `count` bytes from `source[start..]` to `dest[offset..]`. Returns `false` for invalid ranges. Source and destination must not overlap."),
    "Buffer.Move": B([P("buffer", "data", "ref"), P("i32", "start"), P("i32", "offset"), P("i32", "count")], "bool", "Overlap-safe copy within one buffer. Returns `false` for invalid ranges."),
    "Buffer.Adler32": B([P("buffer", "data", "in")], "u32", "Compute the standard Adler-32 checksum (modulus 65521)."),
    "Buffer.Variance32": B([P("buffer", "data", "in"), P("f64", "result", "ref")], "bool", "Population variance of packed signed little-endian `i32` samples. Returns `false` for an empty or misaligned buffer."),
    "Buffer.MinMax32": B([P("buffer", "data", "in"), P("i32", "minimum", "ref"), P("i32", "maximum", "ref")], "bool", "Minimum and maximum of packed signed little-endian `i32` samples. Returns `false` for an empty or misaligned buffer."),
    "Buffer.Mean32": B([P("buffer", "data", "in"), P("f64", "result", "ref")], "bool", "Mean of packed signed little-endian `i32` samples. Returns `false` for an empty or misaligned buffer."),
    "Buffer.SkipJsonSpace": B([P("buffer", "data", "in"), P("i32", "start"), P("i32", "end")], "i32", "First index in `[start, end)` whose byte is not JSON whitespace, else `end`; `-1` for invalid bounds."),
    "Buffer.CsvCount": B([P("buffer", "row", "in")], "i32", "Count fields in one CSV record (no line terminator). Handles quoted commas, newlines, and doubled quotes; returns `-1` for malformed quotes, LF/CR outside quotes, or overflow."),
    "Buffer.CsvField": B([P("buffer", "row", "in"), P("i32", "index"), P("buffer", "dest", "ref")], "i32", "Copy the selected CSV field into `dest` and return bytes written, or `-1` for an invalid/missing field, malformed record, negative index, or short destination. Bytes already copied remain in `dest` on failure."),

    "Str.Length": B([P("str", "text")], "i32", "Byte length of a string (UTF-8 bytes)."),
    "Str.ByteAt": B([P("str", "text"), P("i32", "index")], "i32", "Byte value at `index`. Shorthand: `text[index]`."),
    "Str.LastByte": B([P("str", "text"), P("i32", "start"), P("i32", "end"), P("i32", "byteA"), P("i32", "byteB")], "i32", "Last byte index in `[start, end)` equal to either low byte value, or `-1` when absent or bounds are invalid/reversed."),
    "Str.LastNotByte": B([P("str", "text"), P("i32", "start"), P("i32", "end"), P("i32", "byteA"), P("i32", "byteB")], "i32", "Last byte index in `[start, end)` different from both low byte values, or `-1` when absent or bounds are invalid/reversed."),
    "Str.ToBuffer": B([P("str", "text")], "buffer", "Copy all bytes of a string into a new owned buffer without a NUL terminator."),
    "Str.StartsWith": B([P("str", "text"), P("str", "prefix")], "bool", "True when `text` starts with `prefix`."),
    "Str.EndsWith": B([P("str", "text"), P("str", "suffix")], "bool", "True when `text` ends with `suffix`."),
    "Str.EqualIgnoreCase": B([P("str", "a"), P("str", "b")], "bool", "ASCII case-insensitive string comparison; non-ASCII bytes must match exactly."),
    "Str.Find": B([P("str", "text"), P("str", "part"), P("i32", "offset")], "i32", "First byte index of `part` in `text` at or after `offset`, or `-1`."),
    "Str.ParseI64": B([P("str", "text"), P("i64", "value", "ref")], "bool", "Parse an optional sign and decimal digits into `i64`. Returns `false` and leaves `value` unchanged on failure."),

    "Console.Write": B([P("any", "value", "value")], "bool", "Write a string, integer, or boolean to stdout without a newline."),
    "Console.WriteLine": B([P("any", "value", "value")], "bool", "Write a string, integer, or boolean to stdout followed by a newline. With no argument writes just a newline."),
    "Console.WriteBytes": B([P("buffer", "data", "in"), P("i32", "count")], "bool", "Write the first `count` bytes of a buffer to stdout."),
    "Console.Error": B([P("str", "text")], "void", "Write a string to stderr."),
    "Console.Read": B([P("buffer", "data", "ref")], "i32", "Read one chunk from stdin into a buffer. Returns bytes read, `0` at EOF, or `-1` on error."),

    "F32.Bits": B([P("f32", "value")], "u32", "Raw IEEE-754 bits of an `f32` as `u32`."),
    "F32.FromBits": B([P("u32", "bits")], "f32", "Reinterpret `u32` bits as an `f32`."),
    "F64.Bits": B([P("f64", "value")], "u64", "Raw IEEE-754 bits of an `f64` as `u64`."),
    "F64.FromBits": B([P("u64", "bits")], "f64", "Reinterpret `u64` bits as an `f64`."),

    "File.Read": B([P("str", "path"), P("buffer", "data", "ref")], "i32", "Read up to the buffer capacity from a file. Returns bytes read, `0` at EOF, or `-1` on error."),
    "File.Write": B([P("str", "path"), P("buffer", "data", "in"), P("i32", "count")], "bool", "Write the first `count` bytes of a buffer to a file, creating or truncating it."),

    "Args.Count": B([], "i32", "Number of arguments after the executable."),
    "Args.Get": B([P("i32", "index")], "str", "Argument at zero-based `index`, or an empty string when out of range."),
  };

  const LIBRARY_MODULES = [
    { name: "Math", group: "Math", description: "Scalar math, square roots and trigonometry" },
    { name: "Random", group: "Math", description: "Repeatable random numbers from a seed" },
    { name: "Statistics", group: "Math", description: "Mean, variance and ranges of samples" },
    { name: "Noise", group: "Math", description: "Seeded 2D value noise and fractal noise" },
    { name: "Easing", group: "Math", description: "Animation curves and interpolation" },
    { name: "Vector", group: "Geometry", description: "3D vectors, dot products and cross products" },
    { name: "Matrix", group: "Geometry", description: "Column-major 4x4 transforms" },
    { name: "Quaternion", group: "Geometry", description: "Compose rotations and rotate vectors" },
    { name: "Geometry", group: "Geometry", description: "Points, lines and planar geometry" },
    { name: "Collision", group: "Geometry", description: "Intersection and collision tests" },
    { name: "Ascii", group: "Text & paths", description: "Character classes and case conversion" },
    { name: "Utf8", group: "Text & paths", description: "Validate, decode and encode UTF-8" },
    { name: "Text", group: "Text & paths", description: "Search and transform strings" },
    { name: "Numbers", group: "Text & paths", description: "Parse and format decimal integers" },
    { name: "Path", group: "Text & paths", description: "Work with Windows and Linux paths" },
    { name: "Glob", group: "Text & paths", description: "Match text against wildcard patterns" },
    { name: "Bytes", group: "Binary", description: "Copy, slice and compare byte buffers" },
    { name: "Endian", group: "Binary", description: "Read and write little- and big-endian integers" },
    { name: "Hex", group: "Binary", description: "Convert bytes to and from hexadecimal" },
    { name: "Base64", group: "Binary", description: "Encode and decode RFC 4648 Base64" },
    { name: "Checksum", group: "Binary", description: "CRC-32 and Adler-32 checksums" },
    { name: "VarInt", group: "Binary", description: "Variable-length integer encoding" },
    { name: "IntList", group: "Collections", description: "Indexed lists of signed integers" },
    { name: "IntMap", group: "Collections", description: "Look up integer values by key" },
    { name: "BitSet", group: "Collections", description: "Store and query packed flags" },
    { name: "Queue", group: "Collections", description: "First-in, first-out ring buffers" },
    { name: "Heap", group: "Collections", description: "Min-heap priority queues" },
    { name: "Sort", group: "Collections", description: "Sort and search packed integers" },
    { name: "Json", group: "Data formats", description: "Validate JSON and read object members" },
    { name: "Csv", group: "Data formats", description: "Read comma-separated and quoted fields" },
    { name: "Ini", group: "Data formats", description: "Look up configuration sections and keys" },
    { name: "Url", group: "Data formats", description: "Percent-encode and decode URL components" },
    { name: "DateTime", group: "Data formats", description: "Gregorian dates and Unix epoch days" },
    { name: "Color", group: "Media", description: "RGB channels, conversion and blending" },
    { name: "Image", group: "Media", description: "Transform images on a Graphics canvas" },
    { name: "Ppm", group: "Media", description: "Read and write binary PPM images" },
    { name: "Audio", group: "Media", description: "Generate and mix 16-bit PCM samples" },
    { name: "Wav", group: "Media", description: "Read and write mono PCM WAV audio" },
    { name: "Graphics", group: "Graphics", description: "Draw shapes, manipulate pixels and use BMP" },
    { name: "Window", group: "Graphics", description: "SDL2 windows, events and presentation" },
    { name: "OpenGL", group: "Graphics", description: "SDL2 contexts and OpenGL rendering" },
    { name: "Vulkan", group: "Graphics", description: "Vulkan 1.0 window and offscreen rendering" },
  ];
  const LIBRARY_BY_NAME = Object.fromEntries(LIBRARY_MODULES.map((entry) => [entry.name, entry]));

  const SNIPPETS = [
    { label: "main", detail: "void entry point", insertText: "public void Main() {\n    ${1}\n}", doc: "Public void entry point." },
    { label: "mainret", detail: "i32 entry point", insertText: "public i32 Main() {\n    ${1}\n    return 0;\n}", doc: "Public i32 entry point." },
    { label: "fn", detail: "private function", insertText: "private ${1:void} ${2:Name}(${3}) {\n    ${4}\n}", doc: "Private block-body function." },
    { label: "pubfn", detail: "public function", insertText: "public ${1:void} ${2:Name}(${3}) {\n    ${4}\n}", doc: "Public block-body function." },
    { label: "exprfn", detail: "expression-bodied function", insertText: "${1:private} i32 ${2:Name}(i32 ${3:value}) => ${4:value};", doc: "Expression-bodied function." },
    { label: "if", detail: "if statement", insertText: "if (${1:condition}) {\n    ${2}\n}", doc: "Conditional block." },
    { label: "ifelse", detail: "if/else statement", insertText: "if (${1:condition}) {\n    ${2}\n} else {\n    ${3}\n}", doc: "Conditional with else." },
    { label: "while", detail: "while loop", insertText: "while (${1:condition}) {\n    ${2}\n}", doc: "Loop while condition is true." },
    { label: "usings", detail: "using std", insertText: "using std;", doc: "Import compiler built-ins." },
    { label: "buffer", detail: "allocate buffer", insertText: "mut buffer ${1:data} = Buffer.New(${2:size});", doc: "Create a mutable owned buffer." },
    { label: "writeline", detail: "Console.WriteLine", insertText: "Console.WriteLine(${1:\"text\"});", doc: "Print a line to stdout." },
    { label: "parseargs", detail: "read args model", insertText: "using std;\n\npublic i32 Main() {\n    str arg = Args.Get(0);\n    ${1}\n    return 0;\n}", doc: "Program skeleton using Args." },
  ];

  function formatParam(param) {
    if (param.mode === "in") return `in ${param.type} ${param.name}`;
    if (param.mode === "ref") return `ref ${param.type} ${param.name}`;
    return `${param.type} ${param.name}`;
  }

  function formatBuiltinSignature(name) {
    const def = BUILTINS[name];
    if (!def) return name;
    if (name === "Console.WriteLine" || name === "Console.Write") return `${name}(${def.params[0].type === "any" ? "value" : formatParam(def.params[0])}) -> ${def.returns}`;
    return `${name}(${def.params.map(formatParam).join(", ")}) -> ${def.returns}`;
  }

  return {
    KEYWORDS, CONTROL_KEYWORDS, MODIFIER_KEYWORDS, TYPE_NAMES, STD_NAMESPACES, UNSUPPORTED,
    KEYWORD_DOCS, BUILTINS, LIBRARY_MODULES, LIBRARY_BY_NAME, SNIPPETS,
    formatParam, formatBuiltinSignature,
  };
})();
