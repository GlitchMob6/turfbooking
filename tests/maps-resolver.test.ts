import { describe, expect, it } from "vitest";
import {
  extractCoordinatesFromMapsUrl,
  isAllowedGoogleMapsUrl,
  resolveGoogleMapsLocation,
} from "@/lib/marketplace/maps-resolver";

describe("Google Maps URL resolver & SSRF guard", () => {
  it("accepts HTTPS Google Maps domains and rejects non-Google or HTTP URLs", () => {
    expect(isAllowedGoogleMapsUrl("https://maps.app.goo.gl/abc123")).toBe(true);
    expect(
      isAllowedGoogleMapsUrl(
        "https://www.google.com/maps/place/Sai+Turf/@19.9974,73.7898,17z"
      )
    ).toBe(true);
    expect(isAllowedGoogleMapsUrl("http://maps.app.goo.gl/abc123")).toBe(false);
    expect(isAllowedGoogleMapsUrl("https://evil.example/maps/@19.9,73.7")).toBe(
      false
    );
  });

  it("extracts pin (!3d/!4d), viewport (@lat,lng), and query coordinates", () => {
    expect(
      extractCoordinatesFromMapsUrl(
        "https://www.google.com/maps/place/X/@19.1,73.1,15z/data=!3m1!4b1!3d19.997453!4d73.789802"
      )
    ).toEqual({ lat: 19.997453, lng: 73.789802 });

    expect(
      extractCoordinatesFromMapsUrl(
        "https://www.google.com/maps/@19.9974,73.7898,17z"
      )
    ).toEqual({ lat: 19.9974, lng: 73.7898 });

    expect(
      extractCoordinatesFromMapsUrl(
        "https://www.google.com/maps/search/?api=1&query=20.005,73.78"
      )
    ).toEqual({ lat: 20.005, lng: 73.78 });
  });

  it("follows shortened Google Maps redirects and maps Nominatim response", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith("https://maps.app.goo.gl/")) {
        return new Response(null, {
          status: 302,
          headers: {
            location:
              "https://www.google.com/maps/place/Sai+Turf/@19.997453,73.789802,17z",
          },
        });
      }
      if (url.startsWith("https://nominatim.openstreetmap.org/reverse")) {
        return new Response(
          JSON.stringify({
            display_name: "College Road, Nashik, Maharashtra 422005, India",
            address: {
              suburb: "College Road",
              city: "Nashik",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await resolveGoogleMapsLocation(
      "https://maps.app.goo.gl/testPin",
      { fetchImpl: fakeFetch }
    );
    expect(result).toEqual({
      resolvedUrl:
        "https://www.google.com/maps/place/Sai+Turf/@19.997453,73.789802,17z",
      lat: 19.997453,
      lng: 73.789802,
      locality: "College Road",
      city: "Nashik",
      address: "College Road, Nashik, Maharashtra 422005, India",
      geocodeMatched: true,
    });
  });

  it("blocks redirect outside Google Maps domains (SSRF protection)", async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      });

    await expect(
      resolveGoogleMapsLocation("https://maps.app.goo.gl/evil", {
        fetchImpl: fakeFetch,
      })
    ).rejects.toMatchObject({ code: "INVALID_MAPS_URL" });
  });
});
