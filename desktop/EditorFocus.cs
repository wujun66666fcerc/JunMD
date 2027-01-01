using System;
using System.Linq;
using System.Runtime.InteropServices;

namespace JunMD
{
// .NET Framework's managed UIA wrapper predates AriaProperties. Query the
// original COM interfaces, matching the very same element by runtime ID.
static class EditorFocus
{
    [ComImport, Guid("FF48DBA4-60EF-4201-AA87-54103EEF594E")]
    class CUIAutomation { }
    [ComImport, Guid("30CBE57D-D9D0-452A-AB13-7AC5AC4825EE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomation
    {
        // Unused slots preceding GetFocusedElement in the COM vtable.
        void CompareElements();
        void CompareRuntimeIds();
        void GetRootElement();
        void ElementFromHandle();
        void ElementFromPoint();
        IUIAutomationElement GetFocusedElement();
    }
    [ComImport, Guid("D22108AA-8AC5-49A5-837B-37BBB3D7591E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IUIAutomationElement
    {
        void SetFocus();
        [return: MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_I4)]
        int[] GetRuntimeId();
        void FindFirst();
        void FindAll();
        void FindFirstBuildCache();
        void FindAllBuildCache();
        void BuildUpdatedCache();
        [return: MarshalAs(UnmanagedType.Struct)]
        object GetCurrentPropertyValue(int propertyId);
    }
    internal static bool Multiline(string properties)
    {
        if (String.IsNullOrEmpty(properties)) return false;
        var values = properties.Split(';');
        return values.Contains("multiline=true") && !values.Contains("readonly=true");
    }
    static readonly object Gate = new object();
    static IUIAutomation sharedClient;
    public static bool Matches(int[] id)
    {
        const int AriaProperties = 30102;
        object current = null;
        try
        {
            IUIAutomation client;
            lock (Gate)
            {
                if (sharedClient == null) sharedClient = (IUIAutomation)new CUIAutomation();
                client = sharedClient;
            }
            var element = client.GetFocusedElement();
            current = element;
            return element != null && id.SequenceEqual(element.GetRuntimeId()) &&
                   Multiline(element.GetCurrentPropertyValue(AriaProperties) as string);
        }
        catch (COMException)
        {
            lock (Gate) { sharedClient = null; }
            return false;
        }
        finally
        {
            if (current != null)
                try { Marshal.ReleaseComObject(current); } catch { }
        }
    }
}
}
