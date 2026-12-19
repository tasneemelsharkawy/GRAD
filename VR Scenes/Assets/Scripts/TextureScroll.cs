using UnityEngine;

namespace Aquaphobia
{
    /// <summary>Slowly moves a material's base texture (the shimmering water surface over the aquarium tank).</summary>
    [RequireComponent(typeof(Renderer))]
    public class TextureScroll : MonoBehaviour
    {
        public Vector2 speed = new Vector2(0.01f, 0.006f);
        public string property = "_BaseMap";

        Material mat;
        Vector2 offset;

        void Start()
        {
            mat = GetComponent<Renderer>().material;   // own instance
        }

        void Update()
        {
            if (mat == null) return;
            offset += speed * Time.deltaTime;
            offset.x %= 1f;
            offset.y %= 1f;
            mat.SetTextureOffset(property, offset);
        }

        void OnDestroy()
        {
            if (mat != null) Destroy(mat);
        }
    }
}
