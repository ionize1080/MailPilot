using System;
using DocSharp.Binary.DocFileFormat;
using DocSharp.Binary.OpenXmlLib;
using DocSharp.Binary.OpenXmlLib.WordprocessingML;
using DocSharp.Binary.StructuredStorage.Reader;
using DocSharp.Binary.WordprocessingMLMapping;

internal static class DocPreview {
    static int Main(string[] args) {
        if (args.Length != 2) return 2;
        try {
            using (var input = new StructuredStorageReader(args[0])) {
                var doc = new WordDocument(input);
                using (var output = WordprocessingDocument.Create(args[1], WordprocessingDocumentType.Document))
                    Converter.Convert(doc, output);
            }
            return 0;
        } catch (Exception e) {
            Console.Error.WriteLine(e.GetType().Name);
            return 1;
        }
    }
}
